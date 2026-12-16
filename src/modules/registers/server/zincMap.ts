import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { UserError } from '@/lib/actionResult';
import { isAdminRole } from '@/lib/auth/session';
import { GI_PROCESS, parseGiBasis } from '@/lib/accounts/giContract';
import { pickLotZincRatio, type ContractZincLine, type LotItemFig, type ZincRatio } from '@/lib/registers/zincMap';
import { contractZincPct, type ZincRateRow } from '@/lib/registers/galvLots';
import { d10, logEdit, numOf, optNum, str } from './parse';

// Zinc issued -> lots (Puja 09-12-2026): ratio per lot (decided on the lot > GI contract item / default line on the OUT
// date > % stored on the lot > Costing Master), stored allocations (zinc_issue_allocations, AUTO rebuilt / MANUAL kept)
// and the Admin actions. Pure logic in src/lib/registers/zincMap.ts; the figures are built once in galvOverview
// (src/modules/registers/server/galvLots.ts) for the galvanising page, the job-worker stock page and the zinc due.

let seen = { alloc: false, ratio: false };
/** Tables of migration 20261215100000_zinc_issue_allocations (false before it is applied). */
export async function zincMapTables(): Promise<{ alloc: boolean; ratio: boolean }> {
  if (seen.alloc && seen.ratio) return seen;
  const r = await prisma
    .$queryRaw<{ a: boolean; r: boolean }[]>`SELECT to_regclass('zinc_issue_allocations') IS NOT NULL AS a, to_regclass('galv_lot_zinc_ratio') IS NOT NULL AS r`
    .catch(() => [{ a: false, r: false }]);
  seen = { alloc: !!r[0]?.a, ratio: !!r[0]?.r };
  return seen;
}

export interface StoredAlloc {
  id: number;
  issueId: number;
  lotId: number;
  partyId: number | null;
  kg: number;
  basis: 'AUTO' | 'MANUAL';
  reason: string | null;
  by: string | null;
  at: string;
}
export async function storedAllocations(): Promise<StoredAlloc[]> {
  if (!(await zincMapTables()).alloc) return [];
  const rows = await prisma.$queryRaw<{ id: number; zinc_issue_id: number; out_challan_id: number; party_id: number | null; kg: number; basis: string; reason: string | null; created_by_name: string | null; created_at: Date }[]>`
    SELECT id, zinc_issue_id, out_challan_id, party_id, kg::float8 AS kg, basis, reason, created_by_name, created_at FROM zinc_issue_allocations ORDER BY id`;
  return rows.map((r) => ({ id: r.id, issueId: r.zinc_issue_id, lotId: r.out_challan_id, partyId: r.party_id, kg: r.kg, basis: r.basis === 'MANUAL' ? 'MANUAL' : 'AUTO', reason: r.reason, by: r.created_by_name, at: r.created_at.toISOString() }));
}

export interface RatioLot {
  id: number;
  orderId: number;
  date: string;
  partyId: number | null;
  party: string;
  typedPct: number | null;
}

/** Zinc ratio of every lot (one query per source). */
export async function lotRatios(lots: RatioLot[], masterRates: ZincRateRow[]): Promise<Map<number, ZincRatio>> {
  const out = new Map<number, ZincRatio>();
  if (!lots.length) return out;
  const ids = lots.map((l) => l.id);
  const tables = await zincMapTables();
  const [contracts, decided, items, marks] = await Promise.all([
    prisma.vendorRateContract
      .findMany({ where: { process: GI_PROCESS }, select: { partyId: true, item: true, basis: true, effectiveFrom: true, validTo: true } })
      .catch(() => []),
    tables.ratio
      ? prisma.$queryRaw<{ id: number; pct: number; reason: string; by: string | null }[]>`SELECT out_challan_id AS id, zinc_pct::float8 AS pct, reason, set_by_name AS by FROM galv_lot_zinc_ratio`
      : Promise.resolve([]),
    prisma.galvChallanItem.findMany({ where: { challanId: { in: ids }, direction: 'OUT' }, select: { challanId: true, sectionType: true, size: true, weightKg: true } }),
    prisma.galvChallanLine.findMany({ where: { challanId: { in: ids } }, select: { challanId: true, markNo: true, pieces: true } }),
  ]);
  const linesBy = new Map<number, ContractZincLine[]>();
  for (const c of contracts) {
    const { spec, zincPct } = parseGiBasis(c.basis);
    const a = linesBy.get(c.partyId) ?? [];
    a.push({ item: c.item, spec, zincPct, effectiveFrom: d10(c.effectiveFrom)!, validTo: d10(c.validTo) });
    linesBy.set(c.partyId, a);
  }
  const decidedBy = new Map(decided.map((d) => [d.id, d]));
  const itemsBy = new Map<number, LotItemFig[]>();
  for (const i of items) {
    const a = itemsBy.get(i.challanId) ?? [];
    a.push({ text: `${i.sectionType} ${i.size}`, kg: numOf(i.weightKg) });
    itemsBy.set(i.challanId, a);
  }
  // Lots without item rows: their marks -> BOM line section and unit weight.
  const noItems = lots.filter((l) => !itemsBy.has(l.id));
  const markLines = marks.filter((m) => noItems.some((l) => l.id === m.challanId));
  if (markLines.length) {
    const orderOf = new Map(lots.map((l) => [l.id, l.orderId]));
    const orderIds = [...new Set(noItems.map((l) => l.orderId))];
    const pieces = await prisma.bomPiece.findMany({
      where: { orderId: { in: orderIds }, markNo: { not: null } },
      select: { orderId: true, markNo: true, section: true, description: true, unitWtKg: true, uploadId: true },
      orderBy: { uploadId: 'desc' },
    });
    const pieceOf = new Map<string, (typeof pieces)[number]>();
    for (const p of pieces) {
      const k = `${p.orderId}|${String(p.markNo).toUpperCase().trim()}`;
      if (!pieceOf.has(k)) pieceOf.set(k, p); // latest BOM upload first
    }
    for (const m of markLines) {
      const p = pieceOf.get(`${orderOf.get(m.challanId)}|${m.markNo.toUpperCase().trim()}`);
      const a = itemsBy.get(m.challanId) ?? [];
      const w = numOf(p?.unitWtKg);
      a.push({ text: p?.section ?? p?.description ?? '', kg: w !== null ? w * m.pieces : null });
      itemsBy.set(m.challanId, a);
    }
  }
  for (const l of lots) {
    const d = decidedBy.get(l.id);
    out.set(
      l.id,
      pickLotZincRatio({
        date: l.date,
        decided: d ? { pct: d.pct, reason: d.reason, by: d.by } : null,
        lines: l.partyId !== null ? (linesBy.get(l.partyId) ?? []) : [],
        items: itemsBy.get(l.id) ?? [],
        typedPct: l.typedPct,
        master: contractZincPct(l.party, masterRates, l.date),
      }),
    );
  }
  return out;
}

const lockKey = 912_0091; // one zinc re-map at a time

/**
 * Re-map (Puja 09-12-2026): AUTO rows of the galvanisers (all when `partyIds` is null) deleted and written again from
 * the mapping now (galvOverview); MANUAL rows untouched. Returns what changed. Never throws into a save: callers use
 * `remapZincQuiet`.
 */
export async function remapZinc(partyIds: number[] | null, byName: string, opts: { dry?: boolean } = {}) {
  if (!(await zincMapTables()).alloc) return { stored: false, parties: 0, deleted: 0, written: 0, rows: [] as { issueId: number; lotId: number; partyId: number; kg: number }[] };
  const { galvOverview } = await import('./galvLots');
  const ov = await galvOverview(false);
  const want = ov.zincMap.allocations.filter((a) => a.basis === 'AUTO' && (partyIds === null || partyIds.includes(a.partyId)));
  if (opts.dry) return { stored: true, parties: new Set(want.map((a) => a.partyId)).size, deleted: 0, written: want.length, rows: want };
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(${lockKey}::bigint)::text AS l`;
    const del =
      partyIds === null
        ? await tx.$executeRaw`DELETE FROM zinc_issue_allocations WHERE basis = 'AUTO'`
        : partyIds.length
          ? await tx.$executeRaw`DELETE FROM zinc_issue_allocations WHERE basis = 'AUTO' AND (party_id = ANY(${partyIds}::int[]) OR zinc_issue_id IN (SELECT id FROM zinc_issues WHERE party_id = ANY(${partyIds}::int[])))`
          : 0;
    if (want.length)
      await tx.$executeRaw(
        Prisma.sql`INSERT INTO zinc_issue_allocations (zinc_issue_id, out_challan_id, party_id, kg, basis, created_by_name)
          VALUES ${Prisma.join(want.map((a) => Prisma.sql`(${a.issueId}, ${a.lotId}, ${a.partyId}, ${a.kg}, 'AUTO', ${byName})`))}`,
      );
    return { stored: true, parties: new Set(want.map((a) => a.partyId)).size, deleted: del, written: want.length, rows: want };
  });
}

/** After a zinc issue / OUT lot / ratio save: re-map that galvaniser, never failing the save (error in the log only). */
export async function remapZincQuiet(partyId: number | null | undefined, byName: string) {
  try {
    if (partyId === null || partyId === undefined) return;
    await remapZinc([partyId], `auto: ${byName}`.slice(0, 200));
  } catch (e) {
    console.error('[zinc map] re-map failed', e);
  }
}

async function needAlloc() {
  if (!(await zincMapTables()).alloc) throw new UserError('Zinc mapping is not set up on the server yet (migration 20261215100000_zinc_issue_allocations – set up by the app on its next start).');
}

/** Zinc ratio decided on a lot (Admin, reason). Blank % = back to the GI contract. */
export async function setLotZincRatio(outId: number, rawPct: unknown, rawReason: unknown, user: AuthUser) {
  if (!isAdminRole(user.role)) throw new UserError('Only Admin can decide the zinc ratio of a lot.');
  if (!(await zincMapTables()).ratio) throw new UserError('Lot zinc ratio is not set up on the server yet (migration 20261215100000_zinc_issue_allocations – set up by the app on its next start).');
  const pct = optNum(rawPct, 'Zinc ratio %', { max: 30 });
  const reason = str(rawReason, 300);
  if (pct !== null && !reason) throw new UserError('Give the reason for the lot ratio.');
  const party = await prisma.$transaction(async (tx) => {
    const c = await tx.galvChallan.findUnique({ where: { id: outId }, select: { direction: true, vendorId: true, challanNo: true } });
    if (!c || c.direction !== 'OUT') throw new UserError('Lot (OUT challan) not found.');
    const before = (await tx.$queryRaw<{ pct: number; reason: string }[]>`SELECT zinc_pct::float8 AS pct, reason FROM galv_lot_zinc_ratio WHERE out_challan_id = ${outId}`)[0] ?? null;
    if (pct === null) await tx.$executeRaw`DELETE FROM galv_lot_zinc_ratio WHERE out_challan_id = ${outId}`;
    else
      await tx.$executeRaw`INSERT INTO galv_lot_zinc_ratio (out_challan_id, zinc_pct, reason, set_by_name) VALUES (${outId}, ${pct}, ${reason}, ${user.name})
        ON CONFLICT (out_challan_id) DO UPDATE SET zinc_pct = EXCLUDED.zinc_pct, reason = EXCLUDED.reason, set_by_name = EXCLUDED.set_by_name, set_at = now()`;
    await logEdit(tx, user, 'galv_challans', outId, 'zinc_ratio_decided', before, pct === null ? null : { pct, reason, lot: c.challanNo });
    return c.vendorId;
  });
  await remapZincQuiet(party, user.name);
  return { id: outId };
}

/** Admin re-allocation: kg of an issue put on a lot (MANUAL, reason). The auto run keeps it and maps the rest around it. */
export async function addManualZincAlloc(raw: { issueId: unknown; lotId: unknown; kg: unknown; reason: unknown }, user: AuthUser) {
  if (!isAdminRole(user.role)) throw new UserError('Only Admin can re-allocate zinc.');
  await needAlloc();
  const issueId = Number(raw.issueId);
  const lotId = Number(raw.lotId);
  if (!Number.isInteger(issueId) || !Number.isInteger(lotId)) throw new UserError('Choose the zinc issue and the lot.');
  const kg = optNum(raw.kg, 'Kg', { max: 1e6 });
  if (kg === null || kg <= 0) throw new UserError('Kg must be above 0.');
  const reason = str(raw.reason, 300);
  if (!reason) throw new UserError('Give the reason for the re-allocation.');
  const partyId = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(${lockKey}::bigint)::text AS l`;
    const z = await tx.zincIssue.findUnique({ where: { id: issueId } });
    if (!z) throw new UserError('Zinc issue not found.');
    if (z.kg.toNumber() <= 0) throw new UserError('A zinc return cannot be put on a lot.');
    const c = await tx.galvChallan.findUnique({ where: { id: lotId }, select: { direction: true, vendorId: true, challanNo: true } });
    if (!c || c.direction !== 'OUT') throw new UserError('Lot (OUT challan) not found.');
    if (c.vendorId !== null && c.vendorId !== z.partyId) throw new UserError('The lot belongs to another galvaniser.');
    const man = (await tx.$queryRaw<{ kg: number }[]>`SELECT coalesce(sum(kg), 0)::float8 AS kg FROM zinc_issue_allocations WHERE zinc_issue_id = ${issueId} AND basis = 'MANUAL'`)[0]?.kg ?? 0;
    if (man + kg > z.kg.toNumber() + 0.0005) throw new UserError(`Manual kg on this issue would be ${Math.round((man + kg) * 1000) / 1000} kg, above the ${z.kg.toNumber()} kg issued.`);
    const [row] = await tx.$queryRaw<{ id: number }[]>`INSERT INTO zinc_issue_allocations (zinc_issue_id, out_challan_id, party_id, kg, basis, reason, created_by_name)
      VALUES (${issueId}, ${lotId}, ${z.partyId}, ${kg}, 'MANUAL', ${reason}, ${user.name}) RETURNING id`;
    await logEdit(tx, user, 'zinc_issue_allocations', row.id, 'CREATED', null, { issueId, lot: c.challanNo, kg, basis: 'MANUAL', reason });
    return z.partyId;
  });
  await remapZincQuiet(partyId, user.name);
  return { ok: true };
}

export async function deleteManualZincAlloc(id: number, user: AuthUser) {
  if (!isAdminRole(user.role)) throw new UserError('Only Admin can change a zinc re-allocation.');
  await needAlloc();
  const partyId = await prisma.$transaction(async (tx) => {
    const r = (await tx.$queryRaw<{ id: number; zinc_issue_id: number; out_challan_id: number; party_id: number | null; kg: number; basis: string; reason: string | null }[]>`
      SELECT id, zinc_issue_id, out_challan_id, party_id, kg::float8 AS kg, basis, reason FROM zinc_issue_allocations WHERE id = ${id}`)[0];
    if (!r) throw new UserError('Allocation not found.');
    if (r.basis !== 'MANUAL') throw new UserError('Only a manual re-allocation can be removed – AUTO rows follow the rule.');
    await tx.$executeRaw`DELETE FROM zinc_issue_allocations WHERE id = ${id}`;
    await logEdit(tx, user, 'zinc_issue_allocations', id, 'DELETED', r, null);
    return r.party_id;
  });
  await remapZincQuiet(partyId, user.name);
  return { id };
}

/** Admin "Re-map now": AUTO rows of every galvaniser rebuilt (edit_logs). */
export async function remapAllZinc(user: AuthUser) {
  if (!isAdminRole(user.role)) throw new UserError('Only Admin can re-map zinc.');
  await needAlloc();
  const r = await remapZinc(null, user.name);
  await prisma.editLog.create({ data: { tableName: 'zinc_issue_allocations', recordId: 0, fieldName: 'REMAP_ALL', oldValue: `${r.deleted} AUTO rows`, newValue: `${r.written} AUTO rows`, ...auditUser(user) } });
  return { deleted: r.deleted, written: r.written };
}

