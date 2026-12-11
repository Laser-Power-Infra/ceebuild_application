import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { allocateReceipt, decisionProblems, drillTree, splitGalvKg, weighCheck, type DrillDecision, type DrillItem, type DrillType } from '@/lib/stores/galvDrill';
import { addLotLink } from '@/modules/registers/server/galvLots';
import { ensureGalvLotNos } from '@/modules/tmpl/server/galv';
import { getTmplSettings } from '@/modules/tmpl/server/settings';
import { addChallanItems, zincNorms } from './galv';
import { audit, getStoresSettings, num, ymd } from './common';
import { parseWorksOrderNo, worksOrderNo } from '@/lib/orders/worksOrder';

// Galvanising receive drill (FAC-01 "level-by-level receive drill", 03-12-2026 r4) – /factory/galvanising/receive.
// Read side + one post that goes through the existing receive (addChallanItems) and lot link (addLotLink).

export interface DrillLot {
  outId: number;
  lotNo: string | null;
  challanNo: string;
  date: string;
  galvaniser: string | null;
  /** The order by its works order no. WO-<id> (rule 241, Puja 11-12-2026 – factory screen). */
  order: string;
  sentPcs: number;
  balancePcs: number;
  /** IN challans of the same galvaniser on / after the lot date (newest first) */
  ins: { id: number; challanNo: string; date: string; galvKg: number | null; linked: boolean }[];
}

/** Step 1: open lots (OUT challans with pieces still at the galvaniser) and their galvaniser's IN challans. */
export async function drillLots(q = ''): Promise<DrillLot[]> {
  await ensureGalvLotNos();
  const s = q.trim();
  const wo = parseWorksOrderNo(s); // WO-29 finds the order's lots
  const outs = await prisma.galvChallan.findMany({
    where: { direction: 'OUT', ...(s ? { OR: [{ challanNo: { contains: s, mode: 'insensitive' } }, { jobWorker: { contains: s, mode: 'insensitive' } }, { order: { poNumber: { contains: s, mode: 'insensitive' } } }, ...(wo ? [{ orderId: wo }] : [])] } : {}) },
    orderBy: [{ challanDate: 'desc' }, { id: 'desc' }],
    take: 300,
    select: { id: true, challanNo: true, challanDate: true, jobWorker: true, vendorId: true, orderId: true },
  });
  const items = await prisma.galvChallanItem.findMany({ where: { challanId: { in: outs.map((o) => o.id) }, direction: 'OUT' }, select: { id: true, challanId: true, pieces: true } });
  const back = await prisma.galvChallanItem.groupBy({ by: ['outItemId'], where: { direction: 'IN', outItemId: { in: items.map((i) => i.id) } }, _sum: { pieces: true } });
  const recd = new Map(back.map((b) => [b.outItemId, b._sum.pieces ?? 0]));
  const [lots, links] = await Promise.all([
    prisma.galvLotNo.findMany({ where: { challanId: { in: outs.map((o) => o.id) } } }),
    prisma.galvLotLink.findMany({ where: { outChallanId: { in: outs.map((o) => o.id) } }, select: { outChallanId: true, inChallanId: true } }),
  ]);
  const lotOf = new Map(lots.map((l) => [l.challanId, l.lotNo]));
  const open = outs
    .map((o) => {
      const its = items.filter((i) => i.challanId === o.id);
      const sentPcs = its.reduce((t, i) => t + i.pieces, 0);
      const balancePcs = its.reduce((t, i) => t + Math.max(0, i.pieces - (recd.get(i.id) ?? 0)), 0);
      return { o, sentPcs, balancePcs };
    })
    .filter((x) => x.balancePcs > 0)
    .slice(0, 60);
  const minDate = open.length ? new Date(Math.min(...open.map((x) => x.o.challanDate.getTime()))) : new Date();
  const ins = await prisma.galvChallan.findMany({
    where: { direction: 'IN', challanDate: { gte: minDate } },
    orderBy: [{ challanDate: 'desc' }, { id: 'desc' }],
    take: 300,
    select: { id: true, challanNo: true, challanDate: true, jobWorker: true, vendorId: true, galvWtKg: true },
  });
  return open.map(({ o, sentPcs, balancePcs }) => ({
    outId: o.id,
    lotNo: lotOf.get(o.id) ?? null,
    challanNo: o.challanNo,
    date: ymd(o.challanDate)!,
    galvaniser: o.jobWorker,
    order: worksOrderNo(o.orderId),
    sentPcs,
    balancePcs,
    ins: ins
      .filter((i) => (o.vendorId !== null && i.vendorId !== null ? i.vendorId === o.vendorId : (i.jobWorker ?? '') === (o.jobWorker ?? '')) && i.challanDate >= o.challanDate)
      .map((i) => ({ id: i.id, challanNo: i.challanNo, date: ymd(i.challanDate)!, galvKg: num(i.galvWtKg), linked: links.some((l) => l.outChallanId === o.id && l.inChallanId === i.id) })),
  }));
}

export interface DrillData {
  lot: { outId: number; lotNo: string | null; challanNo: string; date: string; galvaniser: string | null; /** WO-<id> (rule 241). */ order: string; contractZincPct: number | null };
  inn: { id: number; challanNo: string; date: string; galvKg: number | null };
  items: DrillItem[];
  tree: DrillType[];
  linked: boolean;
  settings: { bandPct: number; tolPct: number; fallbackPct: number | null };
  norms: Awaited<ReturnType<typeof zincNorms>>;
}

async function loadDrill(outId: number, inId: number): Promise<DrillData> {
  const [out, inn] = await Promise.all([
    prisma.galvChallan.findUnique({ where: { id: outId }, select: { id: true, direction: true, challanNo: true, challanDate: true, jobWorker: true, vendorId: true, contractZincPct: true, orderId: true } }),
    prisma.galvChallan.findUnique({ where: { id: inId }, select: { id: true, direction: true, challanNo: true, challanDate: true, jobWorker: true, vendorId: true, galvWtKg: true } }),
  ]);
  if (!out || out.direction !== 'OUT') throw new UserError('Lot (OUT challan) not found.');
  if (!inn || inn.direction !== 'IN') throw new UserError('IN challan not found.');
  if (out.vendorId !== null && inn.vendorId !== null && out.vendorId !== inn.vendorId) throw new UserError('The IN challan is from a different galvaniser than the lot.');
  const outItems = await prisma.galvChallanItem.findMany({ where: { challanId: outId, direction: 'OUT' }, orderBy: { id: 'asc' } });
  const back = await prisma.galvChallanItem.groupBy({ by: ['outItemId'], where: { direction: 'IN', outItemId: { in: outItems.map((i) => i.id) } }, _sum: { pieces: true } });
  const recd = new Map(back.map((b) => [b.outItemId, b._sum.pieces ?? 0]));
  const items: DrillItem[] = outItems.map((i) => ({ id: i.id, sectionType: i.sectionType, size: i.size, lengthMm: i.lengthMm, markNo: i.markNo, pieces: i.pieces, weightKg: num(i.weightKg), receivedPcs: recd.get(i.id) ?? 0 }));
  const [ts, ss, norms, lot, link] = await Promise.all([
    getTmplSettings(),
    getStoresSettings(),
    zincNorms(),
    prisma.galvLotNo.findUnique({ where: { challanId: outId } }),
    prisma.galvLotLink.findUnique({ where: { outChallanId_inChallanId: { outChallanId: outId, inChallanId: inId } } }),
  ]);
  return {
    lot: { outId, lotNo: lot?.lotNo ?? null, challanNo: out.challanNo, date: ymd(out.challanDate)!, galvaniser: out.jobWorker, order: worksOrderNo(out.orderId), contractZincPct: num(out.contractZincPct) },
    inn: { id: inId, challanNo: inn.challanNo, date: ymd(inn.challanDate)!, galvKg: num(inn.galvWtKg) },
    items,
    tree: drillTree(items),
    linked: !!link,
    settings: { bandPct: ts.galvPickupBandPct, tolPct: ts.zincNormTolPct, fallbackPct: num(ss.galvZincFallbackPct) },
    norms,
  };
}

export const drillData = loadDrill;

/**
 * Step 4 post. Accept / Short: the received pieces go through the existing receive (addChallanItems – balance
 * check, mixed flag, edit_log) with the weighed galv kg split pro rata, then the existing lot link (addLotLink –
 * black returned / galv kg, so the lot balance, pick-up and bill-match shortage use it) unless this IN challan is
 * already linked to the lot. Reject: nothing is received (pieces stay at the galvaniser), the decision is logged.
 */
export async function postDrillReceive(raw: unknown, user: AuthUser) {
  const i = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const outId = Number(i.outId);
  const inId = Number(i.inId);
  if (!Number.isInteger(outId) || !Number.isInteger(inId)) throw new UserError('Pick the lot and the IN challan.');
  const d = await loadDrill(outId, inId);
  const typed = (i.typed && typeof i.typed === 'object' ? i.typed : {}) as Record<string, number>;
  const { alloc, errors } = allocateReceipt(d.tree, typed);
  if (errors.length) throw new UserError(errors.join(' '));
  const galvKg = i.galvKg === null || i.galvKg === undefined || i.galvKg === '' ? null : Number(i.galvKg);
  if (galvKg !== null && (!Number.isFinite(galvKg) || galvKg < 0 || galvKg > 1e7)) throw new UserError('Galvanised kg is not a valid number.');
  const decision = String(i.decision ?? '') as DrillDecision;
  const reason = typeof i.reason === 'string' ? i.reason.trim().slice(0, 500) : null;
  const w = weighCheck({ alloc, items: d.items, galvKg, contractZincPct: d.lot.contractZincPct, norms: d.norms, date: d.inn.date, fallbackPct: d.settings.fallbackPct, bandPct: d.settings.bandPct, tolPct: d.settings.tolPct });
  const receivedPcs = alloc.reduce((t, a) => t + a.pieces, 0);
  const lotBalancePcs = d.tree.reduce((t, x) => t + x.balancePcs, 0);
  const problems = decisionProblems({ decision, receivedPcs, lotBalancePcs, red: w.red, reason, galvKg });
  if (problems.length) throw new UserError(problems.join(' '));
  const logged = { lot: d.lot.lotNo ?? d.lot.challanNo, inChallan: d.inn.challanNo, decision, reason, receivedPcs, lotBalancePcs, alloc, weigh: { blackKg: w.blackKg, galvKg: w.galvKg, pickupPct: w.pickupPct, band: w.band, zincVsNorm: w.zincVsNorm, red: w.red } };

  if (decision === 'REJECT') {
    await audit(prisma, user, 'galv_receive_drill', inId, 'REJECT', null, logged);
    return { decision, receivedPcs: 0, shortPcs: lotBalancePcs, linked: false };
  }
  const kgs = splitGalvKg(alloc, galvKg);
  await addChallanItems(inId, alloc.map((a, n) => ({ outItemId: a.outItemId, pieces: a.pieces, weightKg: kgs[n] })), user);
  let linked = false;
  let linkNote: string | null = null;
  if (d.linked) linkNote = 'IN challan already linked to this lot – adjust the link on the lots page if the kg changed.';
  else if (w.blackKg === null) linkNote = 'No black kg on the OUT items – link the lot on the lots page.';
  else {
    try {
      await addLotLink({ outChallanId: outId, inChallanId: inId, blackKg: w.blackKg, galvKg, pieces: receivedPcs, remarks: `Receive drill ${decision}${reason ? `: ${reason}` : ''}`.slice(0, 300) }, user);
      linked = true;
    } catch (e) {
      linkNote = `Pieces received; lot link not saved – ${e instanceof Error ? e.message : 'error'}`;
    }
  }
  await audit(prisma, user, 'galv_receive_drill', inId, decision, null, { ...logged, linked, linkNote });
  return { decision, receivedPcs, shortPcs: lotBalancePcs - receivedPcs, linked, linkNote };
}
