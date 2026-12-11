import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { hasAnyRole } from '@/lib/auth/session';
import { allocateLots as allocatePure, autoLots, checkManualShares, checkPinnedKept, sameShares, withPinned, type AllocDemand, type AllocLot, type AllocShare } from '@/lib/rm/lotAllocate';
import { COUNTED_BASIS } from '@/lib/rm/receivedBars';
import { lotShares } from './lotAllocationRead';
import { autoPartDrawingsOnEvent } from '@/modules/drawingmap/server/autoPartDrawingsHook';
import { netSupplied } from '@/lib/satya/openNeed';
import { suppliedBeyondCutByMark } from '@/modules/production/server/suppliedSoFar';

// Received lot -> orders (Puja 06-12-2026, Aanchal 4-5 Dec): every lot's bars are split over the orders that need them
// (indent line's order first, then other live orders by priority, the rest Free stock) in rm_lot_allocations.
// AUTO rows (INDENT / PRIORITY / FREE) are rebuilt by allocateLots; MANUAL rows (reallocateLot) are never touched by it.
// COUNTED rows (Puja 11-12-2026, src/modules/rm/server/receivedBars.ts): bars another order's ISSUED indent counted – kept
// with that order by allocateLots while the indent is issued; a re-allocation by hand must leave it those bars.

const sql = Prisma.sql;
export type AllocUser = { id: number | null; name: string; username?: string; role?: string };

const logName = (u: AllocUser) => (u.username ? `${u.name} (${u.username})` : u.name);
const r3 = (n: number) => Math.round(n * 1000) / 1000;

let tableSeen = false;
/** rm_lot_allocations exists (migration 20261211230000); before it every call is a no-op. */
export async function lotAllocTable(): Promise<boolean> {
  if (tableSeen) return true;
  const r = await prisma.$queryRaw<{ ok: boolean }[]>`SELECT to_regclass('rm_lot_allocations') IS NOT NULL AS ok`.catch(() => [{ ok: false }]);
  tableSeen = !!r[0]?.ok;
  return tableSeen;
}

/**
 * Live pinned rows of these lots (Puja 11-12-2026): COUNTED rows whose indent (named in the reason) is still ISSUED for
 * that order. A COUNTED row of a cancelled indent is not live – it is re-allocated like an automatic row.
 */
export async function livePinnedRows(db: typeof prisma | Prisma.TransactionClient, lotIds: number[]): Promise<{ id: number; lotId: number; orderId: number; bars: number; indentNo: string }[]> {
  if (!lotIds.length) return [];
  const rows = await db
    .$queryRaw<{ id: number; lot_id: number; order_id: number; bars: number; indent_no: string }[]>(sql`
      SELECT a.id, a.lot_id, a.order_id, a.bars, i.indent_no FROM rm_lot_allocations a
      JOIN rm_indents i ON i.indent_no = substring(a.reason from 'IND-[0-9]+-[0-9]+') AND i.order_id = a.order_id AND i.status = 'ISSUED'
      WHERE a.active AND a.basis = ${COUNTED_BASIS} AND a.order_id IS NOT NULL AND a.lot_id IN (${Prisma.join(lotIds)})`)
    .catch(() => [] as { id: number; lot_id: number; order_id: number; bars: number; indent_no: string }[]);
  return rows.map((r) => ({ id: r.id, lotId: r.lot_id, orderId: r.order_id, bars: Number(r.bars), indentNo: r.indent_no }));
}

type LotDb = {
  id: number;
  section_key: string;
  measured_length_mm: number;
  nos: number;
  wt_kg: number | null;
  decision: string;
  indent_line_id: number | null;
  receipt_order_id: number;
  indent_order_id: number | null;
  line_ordered: number | null;
  kgm: number | null;
};

async function loadLots(lotIds: number[]): Promise<LotDb[]> {
  if (!lotIds.length) return [];
  return prisma.$queryRaw<LotDb[]>(sql`
    SELECT l.id, l.section_key, l.measured_length_mm, l.nos, l.wt_kg::float AS wt_kg, l.decision, l.indent_line_id,
      r.order_id AS receipt_order_id, i.order_id AS indent_order_id,
      coalesce(il.ordered_bars, il.bars + il.buffer_bars) AS line_ordered, s.kg_per_m::float AS kgm
    FROM rm_receipt_lots l
    JOIN rm_receipts r ON r.id = l.receipt_id
    LEFT JOIN rm_indent_lines il ON il.id = l.indent_line_id
    LEFT JOIN rm_indents i ON i.id = il.indent_id
    LEFT JOIN section_master s ON s.section_key = l.section_key
    WHERE l.id IN (${Prisma.join(lotIds)})`);
}

const kgPerBarOf = (l: Pick<LotDb, 'wt_kg' | 'nos' | 'kgm' | 'measured_length_mm'>) =>
  l.wt_kg && l.nos > 0 ? l.wt_kg / l.nos : l.kgm ? (l.measured_length_mm / 1000) * l.kgm : 0;

/**
 * Open demand per live order + section (Correct BOM, not cancelled): BOM kg − kg in stock jobs − the larger of
 * (kg in receipt jobs, kg allocated) from lots outside `lotIds`. Jobs for "new RM" are not material and do not count.
 */
async function openDemand(keys: string[], lotIds: number[]): Promise<{ demand: AllocDemand[]; correct: Set<number> }> {
  if (!keys.length) return { demand: [], correct: new Set() };
  const bom = await prisma.$queryRaw<{ order_id: number; section_key: string; kg: number; min_len: number | null; due: Date | null }[]>(sql`
    SELECT o.id AS order_id, p.section_key, sum(p.total_qty * p.length_mm / 1000.0 * coalesce(s.kg_per_m, p.kg_per_m, 0))::float AS kg,
      min(p.length_mm)::int AS min_len, o.delivery_due AS due
    FROM orders o
    JOIN bom_uploads u ON u.id = (SELECT max(x.id) FROM bom_uploads x WHERE x.order_id = o.id) AND u.status = 'CORRECT'
    JOIN bom_pieces p ON p.upload_id = u.id
    LEFT JOIN section_master s ON s.section_key = p.section_key
    WHERE o.cancel_status IS NULL AND p.section_key IN (${Prisma.join(keys)}) AND p.length_mm > 0 AND p.total_qty > 0 AND NOT p.supply_hold AND (p.raw ->> 'Sale item') IS NULL AND NOT p.scope_removed AND NOT p.client_supply AND coalesce(p.raw ->> 'fabOverride', '') <> 'BOUGHT_OUT'
    GROUP BY o.id, p.section_key, o.delivery_due`);
  const orderIds = [...new Set(bom.map((b) => b.order_id))];
  if (!orderIds.length) return { demand: [], correct: new Set() };
  const notLots = lotIds.length ? lotIds : [0];
  const [jobs, allocs, pr, assigned] = await Promise.all([
    prisma.$queryRaw<{ order_id: number; section_key: string; source_type: string; kg: number }[]>(sql`
      SELECT j.order_id, j.section_key, j.source_type, sum(jl.pieces_planned * coalesce(jl.length_mm, 0) / 1000.0 * coalesce(s.kg_per_m, 0))::float AS kg
      FROM production_jobs j JOIN production_job_lines jl ON jl.job_id = j.id LEFT JOIN section_master s ON s.section_key = j.section_key
      WHERE j.order_id IN (${Prisma.join(orderIds)}) AND j.section_key IN (${Prisma.join(keys)}) AND j.source_type IN ('STOCK', 'RECEIPT')
        AND NOT (j.source_type = 'RECEIPT' AND j.source_id IN (${Prisma.join(notLots)}))
      GROUP BY 1, 2, 3`),
    prisma
      .$queryRaw<{ order_id: number; section_key: string; kg: number }[]>(sql`
        SELECT a.order_id, l.section_key, sum(a.kg)::float AS kg
        FROM rm_lot_allocations a JOIN rm_receipt_lots l ON l.id = a.lot_id
        WHERE a.active AND a.order_id IN (${Prisma.join(orderIds)}) AND l.section_key IN (${Prisma.join(keys)}) AND a.lot_id NOT IN (${Prisma.join(notLots)}) AND l.decision <> 'REJECTED'
        GROUP BY 1, 2`)
      .catch(() => [] as { order_id: number; section_key: string; kg: number }[]),
    import('@/modules/production/server/priority').then((m) => m.orderPriorities(orderIds)).catch(() => new Map<number, { rank: number }>()),
    // Puja 09-12-2026: store bars assigned to the order (IND-<order>-STOCK) cover its demand like stock jobs do.
    prisma.$queryRaw<{ order_id: number; section_key: string; kg: number }[]>(sql`
      SELECT split_part(st.reserved_indent_no, '-', 2)::int AS order_id, st.section_key, coalesce(sum(st.qty * st.length_mm / 1000.0 * s.kg_per_m), 0)::float AS kg
      FROM rm_store_stock st LEFT JOIN section_master s ON s.section_key = st.section_key
      WHERE st.active AND st.qty > 0 AND st.reserved_indent_no ~ '^IND-[0-9]+-STOCK$' AND st.section_key IN (${Prisma.join(keys)}) GROUP BY 1, 2`),
  ]);
  const k = (o: number, s: string) => `${o}|${s}`;
  const stockKg = new Map<string, number>();
  const rcptKg = new Map<string, number>();
  for (const j of jobs) (j.source_type === 'STOCK' ? stockKg : rcptKg).set(k(j.order_id, j.section_key), j.kg);
  const allocKg = new Map(allocs.map((a) => [k(a.order_id, a.section_key), a.kg]));
  const assignedKg = new Map(assigned.map((a) => [k(a.order_id, a.section_key), a.kg]));
  const sup = await suppliedKgBySection(orderIds, keys);
  const demand = bom.map((b) => {
    const key = k(b.order_id, b.section_key);
    // Stock jobs are planned on the assigned bars, so the larger of the two (never both).
    const covered = Math.max(stockKg.get(key) ?? 0, assignedKg.get(key) ?? 0) + Math.max(rcptKg.get(key) ?? 0, allocKg.get(key) ?? 0);
    const s = sup.get(key);
    return {
      orderId: b.order_id,
      sectionKey: b.section_key,
      openKg: Math.max(0, b.kg - (s?.kg ?? 0) - covered),
      minPieceMm: s?.minOpenMm !== undefined ? (s.minOpenMm ?? b.min_len) : b.min_len,
      rank: pr.get(b.order_id)?.rank ?? 2,
      due: b.due ? b.due.toISOString().slice(0, 10) : null,
      ...(s && s.kg > 0 ? { suppliedKg: r3(s.kg) } : {}),
    };
  });
  return { demand, correct: new Set(orderIds) };
}

/**
 * Rule 235 extended (Puja 11-12-2026, OZ26826-003): kg per order + section of the BOM pieces already supplied without a
 * cutting entry (suppliedBeyondCutByMark – order_mark_supply SUPPLIED, dispatch packing lists, supplied_trace; pro rata
 * to the dispatched / Tally kg when no mark-wise record), netted per mark in BOM order (netSupplied) over the lines the
 * demand counts; `minOpenMm` = the shortest piece still open (null = none open). Orders without supply are not in the map.
 */
async function suppliedKgBySection(orderIds: number[], keys: string[]): Promise<Map<string, { kg: number; minOpenMm: number | null }>> {
  const out = new Map<string, { kg: number; minOpenMm: number | null }>();
  const beyond = await suppliedBeyondCutByMark(prisma, orderIds);
  const supOrders = [...new Set([...beyond.keys()].map((x) => Number(x.split('|')[0])))];
  if (!supOrders.length) return out;
  // Every counted line of the mark (any section) in BOM order: a mark's supplied pieces go against its lines in order.
  const lines = await prisma.$queryRaw<{ order_id: number; mark: string; section_key: string; qty: number; len: number; kgm: number }[]>(sql`
    SELECT o.id AS order_id, p.mark_no AS mark, p.section_key, floor(p.total_qty)::int AS qty, p.length_mm AS len, coalesce(s.kg_per_m, p.kg_per_m, 0)::float AS kgm
    FROM orders o
    JOIN bom_uploads u ON u.id = (SELECT max(x.id) FROM bom_uploads x WHERE x.order_id = o.id) AND u.status = 'CORRECT'
    JOIN bom_pieces p ON p.upload_id = u.id
    LEFT JOIN section_master s ON s.section_key = p.section_key
    WHERE o.id IN (${Prisma.join(supOrders)}) AND p.mark_no IS NOT NULL AND p.section_key IS NOT NULL AND p.length_mm > 0 AND p.total_qty > 0 AND NOT p.supply_hold AND (p.raw ->> 'Sale item') IS NULL AND NOT p.scope_removed AND NOT p.client_supply AND coalesce(p.raw ->> 'fabOverride', '') <> 'BOUGHT_OUT'
    ORDER BY o.id, p.row_no, p.id`);
  const net = netSupplied(lines.map((l) => ({ orderId: l.order_id, markNo: l.mark, qty: Number(l.qty) })), beyond);
  const want = new Set(keys);
  lines.forEach((l, i) => {
    if (!want.has(l.section_key)) return;
    const key = `${l.order_id}|${l.section_key}`;
    const e = out.get(key) ?? { kg: 0, minOpenMm: null };
    e.kg += net[i].supplied * (Number(l.len) / 1000) * (Number(l.kgm) || 0);
    if (net[i].open > 0) e.minOpenMm = e.minOpenMm === null ? Number(l.len) : Math.min(e.minOpenMm, Number(l.len));
    out.set(key, e);
  });
  return out;
}

/** Orders (of the given) whose latest BOM is ✓ Correct – their demand is known. */
async function correctBomOrders(orderIds: number[]): Promise<Set<number>> {
  if (!orderIds.length) return new Set();
  const rows = await prisma.$queryRaw<{ id: number }[]>(sql`SELECT o.id FROM orders o
    JOIN bom_uploads u ON u.id = (SELECT max(x.id) FROM bom_uploads x WHERE x.order_id = o.id) AND u.status = 'CORRECT'
    WHERE o.id IN (${Prisma.join(orderIds)})`);
  return new Set(rows.map((r) => r.id));
}

export interface AllocRun {
  lots: number;
  changed: number;
  manualKept: number;
  /** Orders that gained or lost a share (for the reservation re-run). */
  orders: number[];
  rows: { lotId: number; shares: AllocShare[] }[];
  skipped: string | null;
}

/**
 * Allocate the lots' bars to orders (AUTO rows). A lot with active MANUAL rows is left as it is; a REJECTED lot loses its
 * AUTO rows. `opts.dry` computes only. Every change is in edit_logs (rm_receipt_lots / allocation).
 */
export async function allocateLots(lotIdsIn: number[], user: AllocUser, opts: { dry?: boolean } = {}): Promise<AllocRun> {
  const lotIds = [...new Set(lotIdsIn.filter((x) => Number.isInteger(x) && x > 0))];
  const empty: AllocRun = { lots: 0, changed: 0, manualKept: 0, orders: [], rows: [], skipped: null };
  if (!lotIds.length) return empty;
  if (!(await lotAllocTable())) return { ...empty, skipped: 'rm_lot_allocations not created yet (migration 20261211230000_rm_lot_allocations)' };
  const all = await loadLots(lotIds);
  const manual = new Set(
    (await prisma.$queryRaw<{ lot_id: number }[]>(sql`SELECT DISTINCT lot_id FROM rm_lot_allocations WHERE active AND basis = 'MANUAL' AND lot_id IN (${Prisma.join(lotIds)})`)).map((r) => r.lot_id),
  );
  const lots = autoLots(all, manual);
  // A deleted lot (Puja 07-12-2026, entry delete approved) loses its AUTO rows like a rejected one.
  const live = lots.filter((l) => l.decision !== 'REJECTED' && l.decision !== 'DELETED');
  const rejected = lots.filter((l) => l.decision === 'REJECTED' || l.decision === 'DELETED');

  // (a) open bars per indent line: ordered − bars of other lots of the line already with the line's order.
  const lineIds = [...new Set(live.map((l) => l.indent_line_id).filter((x): x is number => !!x))];
  const lineOpenBars: Record<number, number> = {};
  if (lineIds.length) {
    const others = await prisma.$queryRaw<{ id: number; indent_line_id: number }[]>(sql`
      SELECT id, indent_line_id FROM rm_receipt_lots WHERE indent_line_id IN (${Prisma.join(lineIds)}) AND decision NOT IN ('REJECTED', 'DELETED') AND id NOT IN (${Prisma.join(lotIds)})`);
    const shares = await lotShares(others.map((o) => o.id));
    const lineOrder = new Map(live.filter((l) => l.indent_line_id).map((l) => [l.indent_line_id!, { order: l.indent_order_id, ordered: l.line_ordered ?? 0 }]));
    for (const [id, v] of lineOrder) lineOpenBars[id] = v.ordered;
    for (const o of others) {
      const lo = lineOrder.get(o.indent_line_id);
      const used = (shares.get(o.id) ?? []).filter((s) => s.orderId === lo?.order).reduce((a, s) => a + s.bars, 0);
      lineOpenBars[o.indent_line_id] = (lineOpenBars[o.indent_line_id] ?? 0) - used;
    }
  }
  const { demand } = await openDemand([...new Set(live.map((l) => l.section_key))], lotIds);
  // Bars counted on an issued indent stay with that order (off the lot, off its demand); their rows are kept.
  const pinned = await livePinnedRows(prisma, lotIds);
  const pinnedIds = pinned.length ? pinned.map((p) => p.id) : [0];
  const known = await correctBomOrders([...new Set(live.map((l) => l.receipt_order_id))]);
  const input: AllocLot[] = live.map((l) => ({
    lotId: l.id,
    sectionKey: l.section_key,
    lengthMm: l.measured_length_mm,
    bars: l.nos,
    kgPerBar: kgPerBarOf(l),
    indentLineId: l.indent_line_id,
    indentOrderId: l.indent_order_id,
    receiptOrderId: l.receipt_order_id,
  }));
  const adj = withPinned(input, demand, pinned);
  const shares = allocatePure(adj.lots, adj.demand, { lineOpenBars, knownOrders: known });
  const byLot = new Map<number, AllocShare[]>();
  for (const s of shares) byLot.set(s.lotId, [...(byLot.get(s.lotId) ?? []), s]);

  const current = await prisma.$queryRaw<{ lot_id: number; order_id: number | null; bars: number; basis: string }[]>(sql`
    SELECT lot_id, order_id, bars, basis FROM rm_lot_allocations WHERE active AND basis <> 'MANUAL' AND lot_id IN (${Prisma.join(lotIds)}) AND id NOT IN (${Prisma.join(pinnedIds)})`);
  const curBy = new Map<number, typeof current>();
  for (const c of current) curBy.set(c.lot_id, [...(curBy.get(c.lot_id) ?? []), c]);

  const orders = new Set<number>();
  const rows: AllocRun['rows'] = [];
  const writes: { lotId: number; was: typeof current; next: AllocShare[] }[] = [];
  for (const l of live) {
    const next = byLot.get(l.id) ?? [];
    const was = curBy.get(l.id) ?? [];
    rows.push({ lotId: l.id, shares: next });
    if (!was.length && !next.length) continue; // every bar pinned (counted on an issued indent)
    if (was.length && sameShares(was.map((w) => ({ orderId: w.order_id, bars: w.bars, basis: w.basis as AllocShare['basis'] })), next)) continue;
    // No rows yet and the whole lot stays on its receipt's order by indent = the reader's fallback already; still written.
    writes.push({ lotId: l.id, was, next });
  }
  for (const l of rejected) if (curBy.get(l.id)?.length) writes.push({ lotId: l.id, was: curBy.get(l.id)!, next: [] });
  for (const w of writes) for (const s of [...w.was.map((x) => x.order_id), ...w.next.map((x) => x.orderId)]) if (s) orders.add(s);

  if (!opts.dry && writes.length) {
    await prisma.$transaction(async (tx) => {
      for (const w of writes) {
        await tx.$executeRaw(sql`UPDATE rm_lot_allocations SET active = false WHERE lot_id = ${w.lotId} AND active AND basis <> 'MANUAL' AND id NOT IN (${Prisma.join(pinnedIds)})`);
        for (const s of w.next) {
          await tx.$executeRaw(sql`INSERT INTO rm_lot_allocations (lot_id, order_id, indent_line_id, bars, kg, basis, created_by_name)
            VALUES (${w.lotId}, ${s.orderId}, ${s.indentLineId}, ${s.bars}, ${r3(s.kg)}, ${s.basis}, ${user.name})`);
        }
        await tx.editLog.create({
          data: {
            tableName: 'rm_receipt_lots',
            recordId: w.lotId,
            fieldName: 'allocation (auto)',
            oldValue: w.was.length ? w.was.map((x) => `${x.order_id ?? 'FREE'}:${x.bars} ${x.basis}`).join(', ') : null,
            newValue: w.next.length ? w.next.map((x) => `${x.orderId ?? 'FREE'}:${x.bars} ${x.basis}`).join(', ') : 'none (lot rejected)',
            userId: user.id,
            userName: logName(user),
          },
        });
      }
    }, { timeout: Math.max(60_000, writes.length * 100), maxWait: 10_000 });
  }
  return { lots: lotIds.length, changed: writes.length, manualKept: manual.size, orders: [...orders], rows, skipped: null };
}

/**
 * Rule 236 Step 3 (Puja 11-12-2026, Maintenance ORDER9_SPLIT_1112): bars an order gives up on a lot follow the automatic
 * rule (allocateLots, src/lib/rm/lotAllocate.ts) – other live orders with open demand of the section by priority (High >
 * Normal > Low, due date), the rest Free – never the orders in `exclude` (its indent line / BOM would take them back).
 * Same open demand as allocateLots, less what the other orders already hold on this lot and `givenKg` (order → kg of the
 * section already placed from other lots in the same run, not written yet). Nothing written.
 */
export async function sharesForFreedBars(lotId: number, bars: number, exclude: number[], givenKg: Map<number, number> = new Map()): Promise<AllocShare[]> {
  const n = Math.max(0, Math.floor(bars));
  if (!n) return [];
  const free: AllocShare[] = [{ lotId, orderId: null, indentLineId: null, bars: n, kg: 0, basis: 'FREE' }];
  if (!(await lotAllocTable())) return free;
  const [lot] = await loadLots([lotId]);
  if (!lot) return free;
  const kgb = kgPerBarOf(lot);
  const ex = new Set(exclude);
  const { demand } = await openDemand([lot.section_key], [lotId]);
  const heldKg = new Map<number, number>();
  for (const s of (await lotShares([lotId])).get(lotId) ?? []) if (s.orderId !== null && !ex.has(s.orderId)) heldKg.set(s.orderId, (heldKg.get(s.orderId) ?? 0) + s.bars * kgb);
  const dem = demand.filter((d) => !ex.has(d.orderId)).map((d) => ({ ...d, openKg: Math.max(0, d.openKg - (heldKg.get(d.orderId) ?? 0) - (givenKg.get(d.orderId) ?? 0)) }));
  // No indent line; the "receipt order" is the order giving the bars up (known, no demand) – so only the priority step and Free.
  const rid = exclude[0] ?? -1;
  return allocatePure([{ lotId, sectionKey: lot.section_key, lengthMm: lot.measured_length_mm, bars: n, kgPerBar: kgb, indentLineId: null, indentOrderId: null, receiptOrderId: rid }], dem, { lineOpenBars: {}, knownOrders: new Set([rid]) });
}

/** Lots received on the order's receipts (not rejected ones too: their AUTO rows are cleared). */
export async function orderLotIds(orderId: number): Promise<number[]> {
  return (await prisma.rmReceiptLot.findMany({ where: { receipt: { orderId } }, select: { id: true } })).map((l) => l.id);
}

/** Reservation (bars to BOM items) re-run for every order that gained or lost a share. Errors become notes. */
export async function reserveOrders(orderIds: number[], user: AuthUser, skip: number[] = []): Promise<string[]> {
  const notes: string[] = [];
  const { generateProductionPlan } = await import('@/modules/production/server/jobs');
  for (const id of [...new Set(orderIds)].filter((x) => !skip.includes(x))) {
    try {
      await generateProductionPlan(id, user, 'INCREMENTAL');
    } catch (e) {
      notes.push(`order #${id}: ${(e as Error).message}`);
    }
  }
  return notes;
}

/** After a receipt / remap: allocate, then re-run the reservation of the other orders with a share. Never throws. */
export async function allocateAndReserve(lotIds: number[], user: AuthUser, skipReserve: number[] = []): Promise<string | null> {
  try {
    const run = await allocateLots(lotIds, user);
    if (run.skipped || !run.changed) return null;
    autoPartDrawingsOnEvent({ kind: 'LOT_ALLOCATED', shares: run.rows.flatMap((r) => r.shares), changedOrders: run.orders }); // backlog 1.9
    const notes = await reserveOrders(run.orders, user, skipReserve);
    return notes.length ? `Lot allocation saved; reservation not updated for ${notes.join('; ')}` : null;
  } catch (e) {
    console.error('[rm] lot allocation', e);
    return `Lot allocation not updated: ${(e as Error).message}`;
  }
}

/**
 * Manual re-allocation of one lot (Admin / Production): bars per order + Free, total = the lot's bars, reason required.
 * Replaces every active row of the lot by MANUAL rows (auto allocation leaves them alone from then on).
 * `opts.quiet` (inspection backfill, rule 227): no part-drawing event and no reservation re-run – the bars are used up
 * for pieces already made, so the orders' plans must not change.
 */
export async function reallocateLot(lotId: number, sharesIn: { orderId: number | null; bars: number }[], reasonIn: unknown, user: AuthUser, opts: { quiet?: boolean } = {}) {
  if (!hasAnyRole(user.role, ['Admin', 'Production'])) throw new UserError('Only Admin or Factory can re-allocate a lot.');
  const reason = String(reasonIn ?? '').trim().slice(0, 500);
  if (!reason) throw new UserError('Give the reason for the re-allocation.');
  if (!(await lotAllocTable())) throw new UserError('Lot allocation is not set up yet (migration 20261211230000_rm_lot_allocations).');
  const [lot] = await loadLots([lotId]);
  if (!lot) throw new UserError('Lot not found.');
  if (lot.decision === 'REJECTED') throw new UserError('A rejected lot is not stock – it cannot be allocated.');
  const shares = sharesIn.map((s) => ({ orderId: s.orderId === null || s.orderId === undefined || (s.orderId as unknown) === '' ? null : Number(s.orderId), bars: Number(s.bars) })).filter((s) => s.bars !== 0 || s.orderId === null);
  const err = checkManualShares(lot.nos, shares.length ? shares : [{ orderId: null, bars: 0 }]);
  if (err) throw new UserError(err);
  const ids = shares.map((s) => s.orderId).filter((x): x is number => x !== null);
  if (ids.some((x) => !Number.isInteger(x) || x <= 0)) throw new UserError('Pick the orders from the list.');
  const found = ids.length ? await prisma.order.findMany({ where: { id: { in: ids } }, select: { id: true } }) : [];
  if (found.length !== new Set(ids).size) throw new UserError('An order in the list was not found.');
  // Bars counted on an issued indent (Puja 11-12-2026) stay with that order: its share must keep them; their rows are kept.
  const pins = await livePinnedRows(prisma, [lotId]);
  if (pins.length) {
    const pos = new Map((await prisma.order.findMany({ where: { id: { in: pins.map((p) => p.orderId) } }, select: { id: true, poNumber: true } })).map((o) => [o.id, o.poNumber]));
    const pinErr = checkPinnedKept(shares, pins.map((p) => ({ ...p, what: `indent ${p.indentNo}${pos.get(p.orderId) ? ` (PO ${pos.get(p.orderId)})` : ''}` })));
    if (pinErr) throw new UserError(pinErr);
  }
  const pinnedOf = new Map<number, number>();
  for (const p of pins) pinnedOf.set(p.orderId, (pinnedOf.get(p.orderId) ?? 0) + p.bars);
  const pinIds = pins.length ? pins.map((p) => p.id) : [0];
  const kgb = kgPerBarOf(lot);
  const before = await lotShares([lotId]);
  const was = before.get(lotId) ?? [];
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw(sql`UPDATE rm_lot_allocations SET active = false WHERE lot_id = ${lotId} AND active AND id NOT IN (${Prisma.join(pinIds)})`);
    for (const s of shares.filter((x) => x.bars > 0)) {
      const bars = s.bars - (s.orderId !== null ? (pinnedOf.get(s.orderId) ?? 0) : 0);
      if (bars <= 0) continue;
      const line = s.orderId !== null && s.orderId === lot.indent_order_id ? lot.indent_line_id : null;
      await tx.$executeRaw(sql`INSERT INTO rm_lot_allocations (lot_id, order_id, indent_line_id, bars, kg, basis, reason, created_by_name)
        VALUES (${lotId}, ${s.orderId}, ${line}, ${bars}, ${r3(bars * kgb)}, 'MANUAL', ${reason}, ${user.name})`);
    }
    await tx.editLog.create({
      data: {
        tableName: 'rm_receipt_lots',
        recordId: lotId,
        fieldName: 'allocation (re-allocated by hand)',
        oldValue: was.map((x) => `${x.orderId ?? 'FREE'}:${x.bars} ${x.basis}`).join(', ') || null,
        newValue: `${shares.filter((x) => x.bars > 0).map((x) => `${x.orderId ?? 'FREE'}:${x.bars}`).join(', ')} – ${reason}${pins.length ? ` (kept: ${pins.map((p) => `${p.orderId}:${p.bars} counted on ${p.indentNo}`).join(', ')})` : ''}`,
        userId: user.id,
        userName: logName(user),
      },
    });
  });
  const touched = [...was.map((x) => x.orderId), ...ids].filter((x): x is number => x !== null);
  if (opts.quiet) return { lotId, note: null };
  autoPartDrawingsOnEvent({ kind: 'LOT_ALLOCATED', shares }); // backlog 1.9
  const notes = await reserveOrders(touched, user);
  return { lotId, note: notes.length ? `Re-allocated; reservation not updated for ${notes.join('; ')}` : null };
}

/** Back to the automatic allocation (Admin / Production, reason logged): MANUAL rows off, allocateLots again. */
export async function resetLotAllocation(lotId: number, reasonIn: unknown, user: AuthUser) {
  if (!hasAnyRole(user.role, ['Admin', 'Production'])) throw new UserError('Only Admin or Factory can re-allocate a lot.');
  const reason = String(reasonIn ?? '').trim().slice(0, 500);
  if (!reason) throw new UserError('Give the reason.');
  if (!(await lotAllocTable())) throw new UserError('Lot allocation is not set up yet.');
  const n = await prisma.$executeRaw(sql`UPDATE rm_lot_allocations SET active = false WHERE lot_id = ${lotId} AND active AND basis = 'MANUAL'`);
  await prisma.editLog.create({ data: { tableName: 'rm_receipt_lots', recordId: lotId, fieldName: 'allocation (back to automatic)', oldValue: `${n} manual row(s)`, newValue: reason, userId: user.id, userName: logName(user) } });
  const note = await allocateAndReserve([lotId], user);
  return { lotId, note };
}

export interface LotAllocView {
  orderId: number | null;
  poNumber: string | null;
  bars: number;
  kg: number;
  basis: string;
}

/** "Allocated to" per lot (order PO no., bars, kg, basis), from the shared reader. */
export async function lotAllocationViews(lotIds: number[]): Promise<Map<number, LotAllocView[]>> {
  const out = new Map<number, LotAllocView[]>();
  if (!lotIds.length) return out;
  const shares = await lotShares(lotIds).catch(() => new Map());
  const orderIds = [...new Set([...shares.values()].flat().map((s) => s.orderId).filter((x): x is number => x !== null))];
  const pos = new Map((orderIds.length ? await prisma.order.findMany({ where: { id: { in: orderIds } }, select: { id: true, poNumber: true } }) : []).map((o) => [o.id, o.poNumber]));
  for (const [lotId, list] of shares) out.set(lotId, list.map((s: { orderId: number | null; bars: number; kg: number; basis: string }) => ({ orderId: s.orderId, poNumber: s.orderId ? (pos.get(s.orderId) ?? `#${s.orderId}`) : null, bars: s.bars, kg: s.kg, basis: s.basis })));
  return out;
}

/** Re-allocate modal: the lot, its current shares and the orders it can go to (current, indent, receipt, live orders using the section). */
export async function lotAllocationOptions(lotId: number) {
  const [lot] = await loadLots([lotId]);
  if (!lot) throw new UserError('Lot not found.');
  const cur = (await lotAllocationViews([lotId])).get(lotId) ?? [];
  const { CLIENT_LABEL_SQL } = await import('@/modules/orders/server/query');
  const extra = [lot.receipt_order_id, lot.indent_order_id, ...cur.map((c) => c.orderId)].filter((x): x is number => !!x);
  const orders = await prisma.$queryRaw<{ id: number; po_number: string; client: string | null }[]>(sql`
    SELECT o.id, o.po_number, ${CLIENT_LABEL_SQL} AS client FROM orders o
    WHERE o.id IN (${Prisma.join(extra.length ? extra : [0])})
      OR (o.cancel_status IS NULL AND EXISTS (SELECT 1 FROM bom_uploads u JOIN bom_pieces p ON p.upload_id = u.id
           WHERE u.id = (SELECT max(x.id) FROM bom_uploads x WHERE x.order_id = o.id) AND p.section_key = ${lot.section_key}))
    ORDER BY o.po_number LIMIT 300`);
  return {
    lotId,
    sectionKey: lot.section_key,
    lengthMm: lot.measured_length_mm,
    bars: lot.nos,
    kgPerBar: r3(kgPerBarOf(lot)),
    current: cur,
    orders: orders.map((o) => ({ id: o.id, poNumber: o.po_number, client: o.client })),
  };
}
