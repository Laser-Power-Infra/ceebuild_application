import { isAdminRole } from '@/lib/auth/session';
import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { approvedSlabs, slabsToEnd, zincCalc, zincSentCheck, zincWithGalvaniser, type ZincCalc, type ZincSlab } from '@/lib/stores/zincNorm';

// Zinc norm per galvaniser with approval (user 04-12-2026; migration 20261204190000_zinc_norms_by_galvaniser).
// Read / written with guarded raw SQL: until the migration is applied the master is shown read-only ("not set up")
// and OUT lots show "Zinc norm not approved".

const ymd = (d: Date | string | null) => (d ? (typeof d === 'string' ? d.slice(0, 10) : d.toISOString().slice(0, 10)) : null);
const n = (v: unknown) => (v === null || v === undefined ? null : Number(v));

type Raw = { id: number; party_id: number | null; party: string | null; tol_pct?: unknown; thk_from_mm: unknown; thk_to_mm: unknown; zinc_pct: unknown; min_dft_um: unknown; effective_from: Date; effective_to: Date | null; note: string | null; status: string; approved_by: string | null; approved_at: Date | null };
const toSlab = (r: Raw): ZincSlab => ({
  id: r.id,
  partyId: r.party_id,
  party: r.party,
  thkFromMm: Number(r.thk_from_mm),
  thkToMm: n(r.thk_to_mm),
  zincPct: Number(r.zinc_pct),
  minCoatingUm: n(r.min_dft_um),
  tolPct: r.tol_pct === undefined ? null : n(r.tol_pct),
  effectiveFrom: ymd(r.effective_from)!,
  effectiveTo: ymd(r.effective_to),
  note: r.note,
  status: (r.status as ZincSlab['status']) ?? 'PENDING',
  approvedBy: r.approved_by,
  approvedAt: r.approved_at ? r.approved_at.toISOString() : null,
});

export async function zincSlabs(): Promise<{ slabs: ZincSlab[]; setUp: boolean; galvanisers: { id: number; name: string }[] }> {
  const galvanisers = await prisma.partyMaster.findMany({ where: { vendorCode: { not: null }, vendorTypes: { has: 'GALVANISER' } }, select: { id: true, name: true }, orderBy: { name: 'asc' } }).catch(() => []);
  try {
    const rows = await prisma.$queryRaw<Raw[]>(Prisma.sql`SELECT z.id, z.party_id, p.name AS party, to_jsonb(z) -> 'tol_pct' AS tol_pct, z.thk_from_mm, z.thk_to_mm, z.zinc_pct, z.min_dft_um, z.effective_from, z.effective_to, z.note, z.status, z.approved_by, z.approved_at
      FROM galv_zinc_norms z LEFT JOIN party_master p ON p.id = z.party_id ORDER BY p.name NULLS LAST, z.thk_from_mm, z.effective_from DESC`);
    return { slabs: rows.map(toSlab), setUp: true, galvanisers };
  } catch {
    // Before the migration: the old rows, shown as pending (no galvaniser).
    const rows = await prisma.galvZincNorm.findMany({ orderBy: [{ thkFromMm: 'asc' }, { effectiveFrom: 'desc' }] }).catch(() => []);
    return {
      setUp: false,
      galvanisers,
      slabs: rows.map((r) => ({ id: r.id, partyId: null, party: null, thkFromMm: Number(r.thkFromMm), thkToMm: n(r.thkToMm), zincPct: Number(r.zincPct), minCoatingUm: n(r.minDftUm), effectiveFrom: ymd(r.effectiveFrom)!, effectiveTo: null, note: r.note, status: 'PENDING' as const, approvedBy: null, approvedAt: null })),
    };
  }
}

const num = (v: unknown, label: string, min: number, max: number, required = true): number | null => {
  const s = String(v ?? '').trim();
  if (!s) {
    if (required) throw new UserError(`${label} is needed.`);
    return null;
  }
  const x = Number(s);
  if (!Number.isFinite(x) || x < min || x > max) throw new UserError(`${label}: ${min}–${max}.`);
  return x;
};

/** Admin: a new slab (or a change = a new slab) – always PENDING until approved. */
export async function addZincSlab(i: Record<string, unknown>, user: AuthUser): Promise<string> {
  const partyId = Number(i.partyId);
  if (!partyId) throw new UserError('Pick the galvaniser (vendor master).');
  const from = num(i.thkFromMm, 'Thickness from (mm)', 0, 200)!;
  const to = num(i.thkToMm, 'Thickness to (mm)', 0, 200, false);
  if (to !== null && to <= from) throw new UserError('Thickness to must be above thickness from.');
  const pct = num(i.zincPct, 'Zinc %', 0, 50)!;
  const um = num(i.minCoatingUm, 'Min coating (µm)', 0, 1000, false);
  const eff = String(i.effectiveFrom ?? '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(eff)) throw new UserError('Effective from is needed.');
  const note = String(i.note ?? '').trim().slice(0, 200) || null;
  const tol = num(i.tolPct, 'Zinc tolerance ± %', 0, 50, false) ?? 2;
  try {
    const [r] = await prisma.$queryRaw<{ id: number }[]>(Prisma.sql`INSERT INTO galv_zinc_norms (party_id, thk_from_mm, thk_to_mm, zinc_pct, min_dft_um, effective_from, note, status, updated_by_name)
      VALUES (${partyId}, ${from}, ${to}, ${pct}, ${um}, ${eff}::date, ${note}, 'PENDING', ${user.name}) RETURNING id`);
    await prisma.$executeRaw(Prisma.sql`UPDATE galv_zinc_norms SET tol_pct = ${tol} WHERE id = ${r.id}`).catch(() => 0);
    await prisma.editLog.create({ data: { tableName: 'galv_zinc_norms', recordId: r.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ partyId, from, to, pct, um, eff, note, status: 'PENDING' }), ...auditUser(user) } });
  } catch (e) {
    if (e instanceof UserError) throw e;
    throw new UserError('The galvaniser-wise zinc norm is not set up on the server yet (migration 20261204190000_zinc_norms_by_galvaniser).');
  }
  return 'Slab saved – pending confirmation (does not apply until approved).';
}

/** Admin: approve (who / when; previous approved slab of the same range ends the day before) or reject (remark). */
export async function decideZincSlab(id: number, approve: boolean, remarkIn: unknown, user: AuthUser): Promise<string> {
  if (!isAdminRole(user.role)) throw new UserError('Only an Admin can approve or reject a zinc norm.');
  const { slabs, setUp } = await zincSlabs();
  if (!setUp) throw new UserError('The galvaniser-wise zinc norm is not set up on the server yet.');
  const s = slabs.find((x) => x.id === id);
  if (!s) throw new UserError('Slab not found.');
  if (s.status !== 'PENDING') throw new UserError(`This slab is already ${s.status.toLowerCase()}.`);
  if (approve) {
    const ends = slabsToEnd(slabs, { ...s, status: 'APPROVED' });
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw(Prisma.sql`UPDATE galv_zinc_norms SET status = 'APPROVED', approved_by = ${user.name}, approved_at = now() WHERE id = ${id}`);
      for (const e of ends) await tx.$executeRaw(Prisma.sql`UPDATE galv_zinc_norms SET effective_to = ${e.effectiveTo}::date WHERE id = ${e.id}`);
      await tx.editLog.create({ data: { tableName: 'galv_zinc_norms', recordId: id, fieldName: 'status', oldValue: 'PENDING', newValue: `APPROVED${ends.length ? ` (ended #${ends.map((e) => e.id).join(', #')} on ${ends[0].effectiveTo})` : ''}`, ...auditUser(user) } });
    });
    return `Slab approved${ends.length ? `; previous slab ends ${ends[0].effectiveTo}` : ''}.`;
  }
  const remark = String(remarkIn ?? '').trim();
  if (!remark) throw new UserError('Give a remark for the rejection.');
  await prisma.$executeRaw(Prisma.sql`UPDATE galv_zinc_norms SET status = 'REJECTED', approved_by = ${user.name}, approved_at = now(), reject_remark = ${remark} WHERE id = ${id}`);
  await prisma.editLog.create({ data: { tableName: 'galv_zinc_norms', recordId: id, fieldName: 'status', oldValue: 'PENDING', newValue: `REJECTED – ${remark}`, ...auditUser(user) } });
  return 'Slab rejected.';
}

export interface LotZinc extends ZincCalc {
  fromSnapshot: boolean;
  galvaniser: string | null;
  sentKg: number | null;
  check: ReturnType<typeof zincSentCheck>;
  tolPct: number;
  /** Zinc lying with this galvaniser, unadjusted (issued − required on its lots), before / incl. this lot. */
  withGalvaniser: { lyingKg: number; dueKg: number };
}

async function snapshotOf(challanId: number): Promise<ZincCalc | null> {
  try {
    const r = await prisma.$queryRaw<{ s: ZincCalc | null }[]>(Prisma.sql`SELECT zinc_norm_snapshot AS s FROM galv_challan_ext WHERE challan_id = ${challanId}`);
    return r[0]?.s ?? null;
  } catch {
    return null;
  }
}

/** Zinc to send on an OUT lot: the kept snapshot, else computed from the approved slabs on the dispatch date. */
export async function lotZinc(challanId: number): Promise<LotZinc | null> {
  const c = await prisma.galvChallan.findUnique({ where: { id: challanId }, select: { id: true, direction: true, challanDate: true, vendorId: true, jobWorker: true } });
  if (!c || c.direction !== 'OUT') return null;
  const [items, ext, snap, { slabs }, tol, ov] = await Promise.all([
    prisma.galvChallanItem.findMany({ where: { challanId }, orderBy: { id: 'asc' } }),
    prisma.galvChallanExt.findUnique({ where: { challanId }, select: { zincSentKg: true } }),
    snapshotOf(challanId),
    zincSlabs(),
    Promise.resolve(2),
    import('@/modules/registers/server/galvLots').then((m) => m.galvOverview(false)).catch(() => null),
  ]);
  const party = c.vendorId ? ((await prisma.partyMaster.findUnique({ where: { id: c.vendorId }, select: { name: true } }))?.name ?? c.jobWorker) : c.jobWorker;
  // Tolerance: the galvaniser's approved slab (default ±2 %, user 05-12-2026).
  const ap = approvedSlabs(slabs, c.vendorId, ymd(c.challanDate)!);
  const tolG = ap.map((x) => x.tolPct).find((x) => x !== null && x !== undefined) ?? tol;
  const calc = snap ?? zincCalc(items.map((i) => ({ size: i.size, markNo: i.markNo, pieces: i.pieces, weightKg: i.weightKg === null ? null : Number(i.weightKg) })), approvedSlabs(slabs, c.vendorId, ymd(c.challanDate)!), party);
  const sent = ext?.zincSentKg === null || ext?.zincSentKg === undefined ? null : Number(ext.zincSentKg);
  const bal = ov?.balances.find((b) => (c.vendorId !== null ? b.partyId === c.vendorId : b.party === party)) ?? null;
  return { ...calc, fromSnapshot: !!snap, galvaniser: party, sentKg: sent, check: zincSentCheck(sent, calc.zincKg || null, tolG), tolPct: tolG, withGalvaniser: zincWithGalvaniser(bal) };
}

/** Keep the norm version on the lot and flag zinc short / excess beyond the tolerance to Admin (Flags to Puja). */
export async function keepLotZinc(challanId: number, user: AuthUser): Promise<void> {
  const z = await lotZinc(challanId);
  if (!z) return;
  if (!z.fromSnapshot) {
    const { fromSnapshot: _a, galvaniser: _b, sentKg: _c, check: _d, tolPct: _e, withGalvaniser: _f, ...calc } = z;
    await prisma.$executeRaw(Prisma.sql`UPDATE galv_challan_ext SET zinc_norm_snapshot = ${JSON.stringify(calc)}::jsonb WHERE challan_id = ${challanId}`).catch(() => 0);
  }
  if (z.check.flag) {
    const c = await prisma.galvChallan.findUnique({ where: { id: challanId }, select: { challanNo: true } });
    const remark = `Zinc ${z.check.kind === 'SHORT' ? 'short' : 'excess'} on OUT ${c?.challanNo ?? challanId} (${z.galvaniser ?? ''}): sent ${z.sentKg} kg vs required ${z.zincKg} kg (${z.check.diffPct} %, tolerance ±${z.tolPct} %).`;
    const open = await prisma.dailyException.findFirst({ where: { kind: 'ZINC', status: 'OPEN', remark: { contains: `on OUT ${c?.challanNo ?? challanId} (` } } }).catch(() => null);
    if (!open) await prisma.dailyException.create({ data: { kind: 'ZINC', pieces: 0, remark } }).catch(() => null);
    await prisma.editLog.create({ data: { tableName: 'galv_challans', recordId: challanId, fieldName: 'zinc_flag', oldValue: null, newValue: remark, ...auditUser(user) } }).catch(() => null);
  }
}

/** IN challan review (user 04-12-2026): per linked OUT lot – zinc sent vs actual pick-up vs the norm, per galvaniser. */
export async function inZincReview(inId: number): Promise<{ outNo: string; galvaniser: string | null; blackKg: number; galvKg: number | null; pickupPct: number | null; normPct: number | null; zincSentKg: number | null; zincRequiredKg: number | null }[]> {
  const links = await prisma.galvLotLink.findMany({ where: { inChallanId: inId } });
  if (!links.length) return [];
  const { pickupPct } = await import('@/lib/stores/zincNorm');
  const outs = await prisma.galvChallan.findMany({ where: { id: { in: links.map((l) => l.outChallanId) } }, select: { id: true, challanNo: true, jobWorker: true } });
  const exts = await prisma.galvChallanExt.findMany({ where: { challanId: { in: outs.map((o) => o.id) } }, select: { challanId: true, zincSentKg: true } });
  const res = [];
  for (const l of links) {
    const o = outs.find((x) => x.id === l.outChallanId);
    const z = await lotZinc(l.outChallanId).catch(() => null);
    const black = Number(l.blackKg);
    const galv = l.galvKg === null ? null : Number(l.galvKg);
    res.push({
      outNo: o?.challanNo ?? `#${l.outChallanId}`,
      galvaniser: z?.galvaniser ?? o?.jobWorker ?? null,
      blackKg: black,
      galvKg: galv,
      pickupPct: pickupPct(black, galv),
      normPct: z && z.steelKg > 0 ? Math.round((z.zincKg / z.steelKg) * 10000) / 100 : null,
      zincSentKg: (() => { const e = exts.find((x) => x.challanId === l.outChallanId)?.zincSentKg; return e === null || e === undefined ? null : Number(e); })(),
      zincRequiredKg: z ? z.zincKg : null,
    });
  }
  return res;
}
