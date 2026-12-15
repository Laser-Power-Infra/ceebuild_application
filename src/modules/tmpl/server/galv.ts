import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { getFabReleases } from '@/modules/qa/server/phase2';
import { assignLotNos, itemsReleaseShort, ownTripsCheck, pickupBand, sumMarks, zincVsNorm } from '@/lib/tmpl/rules';
import { getTmplSettings } from './settings';

/**
 * FAC-01 partials (UI templates rev 1): lot no. G-nn (auto series), hold point 4.1 checked when OUT items
 * are typed on the challan page, zinc vs norm > tolerance in red, pick-up band, own vehicle max trips / day,
 * marker dot on the sampled pieces. Thresholds from tmpl_settings.
 */

const ymd = (d: Date) => d.toISOString().slice(0, 10);

/** Give every OUT challan from the settings date on a G-nn lot no. (idempotent; safe to call on every view). */
export async function ensureGalvLotNos(byName = 'system'): Promise<number> {
  const s = await getTmplSettings();
  const from = new Date(`${s.galvLotFrom}T00:00:00Z`);
  const [outs, existing] = await Promise.all([
    prisma.galvChallan.findMany({ where: { direction: 'OUT', challanDate: { gte: from } }, select: { id: true, challanDate: true, direction: true } }),
    prisma.galvLotNo.findMany({ select: { challanId: true, seq: true } }),
  ]);
  const todo = assignLotNos(
    outs.map((o) => ({ id: o.id, date: ymd(o.challanDate), direction: o.direction })),
    existing,
    s.galvLotPrefix,
    s.galvLotFrom,
  );
  if (!todo.length) return 0;
  try {
    await prisma.$transaction(async (tx) => {
      await tx.galvLotNo.createMany({ data: todo.map((t) => ({ challanId: t.challanId, seq: t.seq, lotNo: t.lotNo, createdByName: byName })), skipDuplicates: true });
      await tx.editLog.createMany({ data: todo.map((t) => ({ tableName: 'galv_lot_nos', recordId: t.challanId, fieldName: 'lot_no', oldValue: null, newValue: t.lotNo, userName: byName })) });
    });
  } catch (e) {
    // Two requests numbering at the same time: the unique index refuses the second; the next view retries.
    if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')) throw e;
  }
  return todo.length;
}

/** challan id -> lot no. */
export async function lotNoMap(challanIds: number[]): Promise<Map<number, string>> {
  if (!challanIds.length) return new Map();
  const rows = await prisma.galvLotNo.findMany({ where: { challanId: { in: challanIds } } });
  return new Map(rows.map((r) => [r.challanId, r.lotNo]));
}

/**
 * Hold point 4.1 on the OUT challan page: the marks typed as OUT items must be released for galvanising
 * (order-level release, else the fab-lot releases). Throws with the marks short. No QAP / no 4.1 checkpoint =
 * nothing to check (same rule as the register guard).
 */
export async function assertOutItemsReleased(challanId: number, newItems: { markNo: string | null; pieces: number }[]) {
  const c = await prisma.galvChallan.findUnique({ where: { id: challanId }, select: { orderId: true, direction: true } });
  if (!c || c.direction !== 'OUT') return;
  const { galv41HoldOn } = await import('@/modules/qa/server/galv41Hold');
  if (!(await galv41HoldOn())) return; // exec_settings GALV_41_HOLD = false: 4.1 not a block for now (user 15-12-2026)
  const st = await getFabReleases(c.orderId);
  if (!st.hasQap || !st.hasCheckpoint || st.orderReleased) return;
  const [lines, items] = await Promise.all([
    prisma.galvChallanLine.findMany({ where: { challanId }, select: { markNo: true, pieces: true } }),
    prisma.galvChallanItem.findMany({ where: { challanId, direction: 'OUT' }, select: { markNo: true, pieces: true } }),
  ]);
  const thisLines = sumMarks(lines);
  const released = new Map(st.byMark.map((m) => [m.markNo, m.released]));
  const sentOther = new Map(st.byMark.map((m) => [m.markNo, Math.max(0, m.sent - (thisLines.get(m.markNo) ?? 0))]));
  const unmarked = newItems.filter((i) => !String(i.markNo ?? '').trim() && i.pieces > 0);
  if (unmarked.length) throw new UserError('Hold point 4.1: give the mark no. on every OUT item – only marks released for galvanising (4.1) can be sent.');
  const short = itemsReleaseShort(released, sentOther, sumMarks([...items, ...newItems]));
  if (short.length) {
    throw new UserError(
      `Hold point 4.1 not released for ${short
        .slice(0, 8)
        .map((s) => `${s.markNo} (released ${s.released}, on other challans ${s.sentOther}, on this challan ${s.wanted})`)
        .join(', ')}. Record the 4.1 release for the fab lot on the order's QA records & compliance tab first.`,
    );
  }
}

export interface GalvFlags {
  lotNo: string | null;
  zinc: { diffPct: number | null; red: boolean; tolPct: number };
  pickup: { pickupPct: number | null; low: number | null; high: number | null; outside: boolean; bandPct: number; normPct: number | null };
  trips: { trips: number; max: number; over: boolean; date: string };
  marker: { markerDot: boolean; markedPcs: number | null; colour: string | null; markedByName: string | null } | null;
}

/** Flags of one challan for the challan page. `zincNormKg` / `zincSentKg` come from the existing detail. */
export async function galvFlags(challanId: number, ctx: { zincNormKg: number | null; zincSentKg: number | null }): Promise<GalvFlags> {
  const s = await getTmplSettings();
  const c = await prisma.galvChallan.findUnique({ where: { id: challanId }, select: { id: true, direction: true, challanDate: true, blackWtKg: true, contractZincPct: true } });
  if (!c) throw new UserError('Challan not found.');
  await ensureGalvLotNos();
  const lot = await prisma.galvLotNo.findUnique({ where: { challanId } });
  const zinc = zincVsNorm(ctx.zincSentKg, ctx.zincNormKg, s.zincNormTolPct);

  // Pick-up: OUT = its linked IN trips; IN = the trips linked to it.
  const links = await prisma.galvLotLink.findMany({ where: c.direction === 'OUT' ? { outChallanId: challanId } : { inChallanId: challanId } });
  const black = links.reduce((t, l) => t + Number(l.blackKg), 0);
  const galvLinks = links.filter((l) => l.galvKg !== null);
  const galv = galvLinks.length ? galvLinks.reduce((t, l) => t + Number(l.galvKg), 0) : null;
  const blackForGalv = galvLinks.reduce((t, l) => t + Number(l.blackKg), 0);
  let normPct: number | null = c.contractZincPct !== null ? Number(c.contractZincPct) : null;
  if (normPct === null && c.direction === 'OUT' && ctx.zincNormKg && c.blackWtKg && Number(c.blackWtKg) > 0) normPct = Math.round((ctx.zincNormKg / Number(c.blackWtKg)) * 10000) / 100;
  if (normPct === null && c.direction === 'IN' && links.length) {
    const outs = await prisma.galvChallan.findMany({ where: { id: { in: links.map((l) => l.outChallanId) } }, select: { contractZincPct: true } });
    const ps = outs.map((o) => (o.contractZincPct === null ? null : Number(o.contractZincPct))).filter((x): x is number => x !== null);
    normPct = ps.length ? Math.max(...ps) : null;
  }
  const pickup = pickupBand(galv === null ? null : blackForGalv || black, galv, normPct, s.galvPickupBandPct);

  // Own vehicle trips that day (challans of the day marked own vehicle).
  const sameDay = await prisma.galvChallan.findMany({ where: { challanDate: c.challanDate }, select: { id: true } });
  const own = await prisma.galvChallanExt.count({ where: { challanId: { in: sameDay.map((x) => x.id) }, ownVehicle: true } });
  const trips = { ...ownTripsCheck(own, s.ownVehicleMaxTripsDay), date: ymd(c.challanDate) };

  const m = c.direction === 'IN' ? await prisma.galvSampleMarker.findUnique({ where: { inChallanId: challanId } }) : null;
  return {
    lotNo: lot?.lotNo ?? null,
    zinc: { ...zinc, tolPct: s.zincNormTolPct },
    pickup: { ...pickup, bandPct: s.galvPickupBandPct, normPct },
    trips,
    marker: m ? { markerDot: m.markerDot, markedPcs: m.markedPcs, colour: m.colour, markedByName: m.markedByName } : null,
  };
}

/** Own-vehicle tick on a challan: refused when the day already has the maximum own trips (settings). */
export async function assertOwnTripAllowed(challanId: number, ownVehicle: boolean) {
  if (!ownVehicle) return;
  const s = await getTmplSettings();
  const c = await prisma.galvChallan.findUnique({ where: { id: challanId }, select: { challanDate: true } });
  if (!c) return;
  const ext = await prisma.galvChallanExt.findUnique({ where: { challanId } });
  if (ext?.ownVehicle) return; // already counted
  const sameDay = await prisma.galvChallan.findMany({ where: { challanDate: c.challanDate }, select: { id: true } });
  const own = await prisma.galvChallanExt.count({ where: { challanId: { in: sameDay.map((x) => x.id) }, ownVehicle: true } });
  const chk = ownTripsCheck(own + 1, s.ownVehicleMaxTripsDay);
  if (chk.over) throw new UserError(`Own vehicle: already ${own} trip(s) on ${ymd(c.challanDate)} (max ${s.ownVehicleMaxTripsDay} per day, settings). Use a hired vehicle.`);
}

/** Marker dot on the sampled pieces of an IN challan (template FAC-01 in_flow; sample no. in the record only). */
export async function saveSampleMarker(inChallanId: number, input: Record<string, unknown>, user: AuthUser) {
  const c = await prisma.galvChallan.findUnique({ where: { id: inChallanId }, select: { direction: true } });
  if (!c || c.direction !== 'IN') throw new UserError('The marker dot is recorded on a received (IN) challan.');
  const sample = await prisma.galvSample.findUnique({ where: { inChallanId } });
  const markerDot = input.markerDot === 'on' || input.markerDot === true;
  const pcs = input.markedPcs === undefined || input.markedPcs === '' ? (sample?.sampleSize ?? null) : Math.round(Number(input.markedPcs));
  if (pcs !== null && (!Number.isFinite(pcs) || pcs < 0 || pcs > 100000)) throw new UserError('Marked pieces: give a number.');
  const data = { markerDot, markedPcs: pcs, colour: String(input.colour ?? '').trim().slice(0, 30) || null, remarks: String(input.remarks ?? '').trim().slice(0, 300) || null, markedByName: user.name, markedAt: new Date() };
  await prisma.$transaction(async (tx) => {
    const prev = await tx.galvSampleMarker.findUnique({ where: { inChallanId } });
    await tx.galvSampleMarker.upsert({ where: { inChallanId }, create: { inChallanId, ...data }, update: data });
    await tx.editLog.create({ data: { tableName: 'galv_sample_markers', recordId: inChallanId, fieldName: prev ? 'marker_dot' : 'ALL_FIELDS', oldValue: prev ? JSON.stringify({ markerDot: prev.markerDot, markedPcs: prev.markedPcs }) : 'NONE (New Record)', newValue: JSON.stringify({ markerDot, markedPcs: pcs, colour: data.colour }), ...auditUser(user) } });
  });
}
