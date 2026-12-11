import 'server-only';
import { Prisma } from '@prisma/client';
import type { prisma } from '@/lib/prisma';
import { combineSupplied, madeByMark, madeKgOfOrders, needMarkKey, orderMarkKey, proRataShare, suppliedBeyondCut, type MadeOfMark, type SuppliedRow } from '@/lib/satya/openNeed';
import { ORDER_STATS } from '@/modules/orders/server/query';
import { cutPiecesByMark, type CutByMark } from './cutSoFar';

// Pieces supplied so far per order + mark, by source – ONE count for the open need (src/modules/production/server/
// openNeed.ts: Assign to order, Auto-assign free stock, Home "Can start now from stock", RM indent stock first / already
// made). Puja 11-12-2026: dispatched / part-dispatched orders count only their undispatched balance. Sources
// (combineSupplied in src/lib/satya/openNeed.ts adds APP to the highest LEGACY_* of the same order + mark):
//  - APP                 packing lists of recorded dispatches (packing_lists with dispatch_id of an existing dispatches
//                        row, mark-wise packing_list_lines.pieces);
//  - LEGACY_TRACE        supplied_trace.supplied_pcs (legacy register backward record);
//  - LEGACY_MARK_SUPPLY  order_mark_supply (migration 20261219120000_order_mark_supply, Maintenance ORDER9_SPLIT_1112):
//                        active SUPPLIED rows = supplied pieces of the mark (the same reading as suppliedPcsByMark in
//                        src/modules/orders/server/markSupply.ts); SHORT_SUPPLY rows are never supplied – an order with
//                        any active row is mark-wise (0 pcs rows), so no pro rata is assumed for it.
// Order-level dispatch kg without any mark-wise row (Tally-mapped invoices, app dispatches without a packing list) is
// not split here: the netting takes it pro rata to the kg ("Assumed", see proRataShare).
// Mark = upper(btrim(mark_no)) like cutPiecesByMark. Safe inside a transaction: optional tables are looked up first
// (a failing statement would abort the transaction).

const sql = Prisma.sql;
type Db = Prisma.TransactionClient | typeof prisma;

async function present(db: Db): Promise<{ trace: boolean; markSupply: boolean }> {
  const r = await db.$queryRaw<{ trace: boolean; ms: boolean }[]>(sql`SELECT
      to_regclass('public.supplied_trace') IS NOT NULL AS trace,
      to_regclass('public.order_mark_supply') IS NOT NULL AS ms`);
  return { trace: !!r[0]?.trace, markSupply: !!r[0]?.ms };
}

export async function suppliedSourcesByMark(db: Db, orderIds: number[]): Promise<SuppliedRow[]> {
  if (!orderIds.length) return [];
  const ids = Prisma.join(orderIds);
  const has = await present(db);
  const [app, trace, ms] = await Promise.all([
    db.$queryRaw<SuppliedRow[]>(sql`SELECT pl.order_id AS "orderId", upper(btrim(l.mark_no)) AS mark, coalesce(sum(l.pieces), 0)::int AS pieces, 'APP' AS source
        FROM packing_list_lines l JOIN packing_lists pl ON pl.id = l.packing_list_id
        WHERE pl.order_id IN (${ids}) AND pl.dispatch_id IS NOT NULL AND EXISTS (SELECT 1 FROM dispatches d WHERE d.id = pl.dispatch_id AND d.order_id = pl.order_id)
        GROUP BY 1, 2`),
    has.trace
      ? db.$queryRaw<SuppliedRow[]>(sql`SELECT order_id AS "orderId", upper(btrim(mark_no)) AS mark, floor(coalesce(sum(supplied_pcs), 0))::int AS pieces, 'LEGACY_TRACE' AS source
          FROM supplied_trace WHERE order_id IN (${ids}) AND mark_no IS NOT NULL GROUP BY 1, 2`)
      : Promise.resolve([] as SuppliedRow[]),
    has.markSupply
      ? db.$queryRaw<SuppliedRow[]>(sql`SELECT order_id AS "orderId", upper(btrim(mark_no)) AS mark,
            floor(coalesce(sum(CASE WHEN kind = 'SUPPLIED' THEN pcs ELSE 0 END), 0))::int AS pieces, 'LEGACY_MARK_SUPPLY' AS source
          FROM order_mark_supply WHERE active AND order_id IN (${ids}) AND mark_no IS NOT NULL GROUP BY 1, 2`)
      : Promise.resolve([] as SuppliedRow[]),
  ]);
  // Mark-supply rows of 0 pcs (short supply only) stay: they make the order mark-wise (combineSupplied).
  return [...app.filter((r) => Number(r.pieces) > 0), ...trace.filter((r) => Number(r.pieces) > 0), ...ms].filter((r) => r.mark);
}

// ---------------------------------------------------------------------------------------------------------------------
// Rule 235 extended (Puja 11-12-2026): ONE "made" count per order + mark for every planning consumer – production plan
// (generateProductionPlan), daily plan / draft cards / receipt plan / cutting optimizer (openDemand), machine plan, RM lot
// AUTO allocation, stock first (plan reduce), RM indent (madePiecesByMark) and the cockpit forecast. Pure rules:
// madeByMark / suppliedBeyondCut / netSupplied in src/lib/satya/openNeed.ts.

/** BOM qty per order + mark of the orders' latest BOM (orderMarkKey) – the pro rata base, as the open need reads it. */
async function bomQtyByMark(db: Db, orderIds: number[]): Promise<Map<string, { qty: number; kg: number }>> {
  const out = new Map<string, { qty: number; kg: number }>();
  if (!orderIds.length) return out;
  const rows = await db.$queryRaw<{ orderId: number; mark: string; qty: number; kg: number | null }[]>(sql`
    SELECT u.order_id AS "orderId", upper(btrim(p.mark_no)) AS mark, floor(coalesce(sum(p.total_qty), 0))::int AS qty, coalesce(sum(p.total_wt_kg), 0)::float AS kg
    FROM bom_pieces p JOIN bom_uploads u ON u.id = p.upload_id
    WHERE u.id IN (SELECT max(x.id) FROM bom_uploads x WHERE x.order_id IN (${Prisma.join(orderIds)}) GROUP BY x.order_id)
      AND NOT p.scope_removed AND NOT p.client_supply AND p.mark_no IS NOT NULL GROUP BY 1, 2`);
  for (const r of rows) out.set(orderMarkKey(r.orderId, r.mark), { qty: Number(r.qty) || 0, kg: Number(r.kg) || 0 });
  return out;
}

/**
 * Pieces made per order + mark (orderMarkKey) = max(cut, supplied): supplied = suppliedSourcesByMark (packing lists of
 * dispatches + the highest legacy record – order_mark_supply SUPPLIED, supplied_trace; SHORT_SUPPLY never supplied);
 * an order without a mark-wise record but with an order-level dispatch / Tally kg: pro rata to that kg ("Assumed").
 * `cutRows` = the caller's cutPiecesByMark rows when already read. Safe inside a transaction. No supply anywhere =
 * made = cut for every mark (consumers unchanged).
 */
export async function madeByOrderMark(db: Db, orderIds: number[], cutRows?: CutByMark[]): Promise<Map<string, MadeOfMark>> {
  const ids = [...new Set(orderIds)];
  if (!ids.length) return new Map();
  const idSet = new Set(ids);
  const [cut, rows] = await Promise.all([cutRows ? Promise.resolve(cutRows) : cutPiecesByMark(db, ids), suppliedSourcesByMark(db, ids)]);
  const cutMap = new Map<string, number>();
  for (const c of cut) if (idSet.has(c.orderId)) cutMap.set(orderMarkKey(c.orderId, c.mark), (cutMap.get(orderMarkKey(c.orderId, c.mark)) ?? 0) + Number(c.pieces));
  const sup = combineSupplied(rows);
  const proRata = new Map<number, number>();
  let bomOfMark = new Map<string, number>();
  // Pro rata only for orders without a mark-wise record that have something dispatched / billed at all (cheap filter:
  // the per-order figures are read for those only).
  const rest = ids.filter((id) => !sup.markWise.has(id));
  if (rest.length) {
    const kg = await db.$queryRaw<{ id: number; disp: number | null; bom: number | null }[]>(sql`
      SELECT o.id, s.disp_wt::float AS disp, s.bom_wt::float AS bom FROM orders o ${ORDER_STATS}
      WHERE o.id IN (${Prisma.join(rest)}) AND (o.cancel_status IS NOT NULL OR EXISTS (SELECT 1 FROM dispatches d WHERE d.order_id = o.id)
        OR EXISTS (SELECT 1 FROM tl_order_links tl WHERE tl.order_id = o.id AND tl.tl_table = 'tl_sales'))`);
    for (const r of kg) {
      const share = proRataShare(r.disp, r.bom);
      if (share !== null) proRata.set(Number(r.id), share);
    }
    if (proRata.size) bomOfMark = new Map([...(await bomQtyByMark(db, [...proRata.keys()]))].map(([k, v]) => [k, v.qty]));
  }
  return madeByMark(cutMap, sup.byMark, proRata, bomOfMark);
}

/** Supplied pieces not accounted for by cutting entries, per order + mark (orderMarkKey) – what a consumer nets on top. */
export async function suppliedBeyondCutByMark(db: Db, orderIds: number[], cutRows?: CutByMark[]): Promise<Map<string, number>> {
  return suppliedBeyondCut(await madeByOrderMark(db, orderIds, cutRows));
}

/**
 * Cockpit forecast (rule 235 extended): kg made per order for the orders with a mark-wise supply record (packing lists /
 * order_mark_supply / supplied_trace) – Σ min(BOM qty, max(cut, supplied)) × unit kg. Other orders are not in the map.
 */
export async function madeKgByOrder(db: Db, orderIds: number[]): Promise<Map<number, number>> {
  const ids = [...new Set(orderIds)];
  if (!ids.length) return new Map();
  const sup = combineSupplied(await suppliedSourcesByMark(db, ids));
  const mw = ids.filter((id) => sup.markWise.has(id));
  if (!mw.length) return new Map();
  const [cut, bom] = await Promise.all([cutPiecesByMark(db, mw), bomQtyByMark(db, mw)]);
  const cutMap = new Map(cut.map((c) => [orderMarkKey(c.orderId, needMarkKey(c.mark)), Number(c.pieces)]));
  return madeKgOfOrders(madeByMark(cutMap, sup.byMark, new Map(), new Map()), new Set(mw), bom);
}
