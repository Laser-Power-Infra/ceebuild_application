import 'server-only';
import { Prisma } from '@prisma/client';
import type { prisma } from '@/lib/prisma';
import type { SuppliedRow } from '@/lib/satya/openNeed';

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
