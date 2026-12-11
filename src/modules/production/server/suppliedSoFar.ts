import 'server-only';
import { Prisma } from '@prisma/client';
import type { prisma } from '@/lib/prisma';
import type { SuppliedRow } from '@/lib/satya/openNeed';

// Pieces supplied so far per order + mark – ONE count for the open need (src/modules/production/server/openNeed.ts:
// Assign to order, Auto-assign free stock, Home "Can start now from stock", RM indent stock first / already made).
// Puja 11-12-2026: dispatched / part-dispatched orders count only their undispatched balance. Sources (rows per source;
// combineSupplied in src/lib/satya/openNeed.ts adds APP to the highest LEGACY_* of the same order + mark):
//  - APP            packing lists of recorded dispatches (packing_lists with dispatch_id of an existing dispatches row,
//                   mark-wise packing_list_lines.pieces) – a legacy supply booked as a dispatch + its packing list counts here;
//  - LEGACY_TRACE   supplied_trace.supplied_pcs (legacy register backward record);
//  - LEGACY_MARKS   order_supplied_marks (order_id, mark_no, pcs [, active]) – mark-wise "Supplied – legacy dispatch (billed,
//                   invoices mapped)" rows written by a Maintenance job (e.g. ORDER9_SPLIT_1112); read only when the table
//                   exists; rows with active = false (undone) are left out when the column exists.
// Order-level dispatch kg without any mark-wise row (Tally-mapped invoices, app dispatches without a packing list) is
// not split here: the netting takes it pro rata to the kg ("Assumed", see proRataShare).
// Mark = upper(btrim(mark_no)) like cutPiecesByMark. Safe inside a transaction: optional tables / columns are looked up
// first (a failing statement would abort the transaction).

const sql = Prisma.sql;
type Db = Prisma.TransactionClient | typeof prisma;

export const LEGACY_MARKS_TABLE = 'order_supplied_marks';

async function present(db: Db): Promise<{ trace: boolean; marks: boolean; marksActive: boolean }> {
  const r = await db.$queryRaw<{ trace: boolean; marks: boolean; active: boolean }[]>(sql`SELECT
      to_regclass('public.supplied_trace') IS NOT NULL AS trace,
      to_regclass(${`public.${LEGACY_MARKS_TABLE}`}) IS NOT NULL AS marks,
      EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = ${LEGACY_MARKS_TABLE} AND column_name = 'active') AS active`);
  return { trace: !!r[0]?.trace, marks: !!r[0]?.marks, marksActive: !!r[0]?.active };
}

export async function suppliedPcsByMark(db: Db, orderIds: number[]): Promise<SuppliedRow[]> {
  if (!orderIds.length) return [];
  const ids = Prisma.join(orderIds);
  const has = await present(db);
  const [app, trace, marks] = await Promise.all([
    db.$queryRaw<SuppliedRow[]>(sql`SELECT pl.order_id AS "orderId", upper(btrim(l.mark_no)) AS mark, coalesce(sum(l.pieces), 0)::int AS pieces, 'APP' AS source
        FROM packing_list_lines l JOIN packing_lists pl ON pl.id = l.packing_list_id
        WHERE pl.order_id IN (${ids}) AND pl.dispatch_id IS NOT NULL AND EXISTS (SELECT 1 FROM dispatches d WHERE d.id = pl.dispatch_id AND d.order_id = pl.order_id)
        GROUP BY 1, 2`),
    has.trace
      ? db.$queryRaw<SuppliedRow[]>(sql`SELECT order_id AS "orderId", upper(btrim(mark_no)) AS mark, floor(coalesce(sum(supplied_pcs), 0))::int AS pieces, 'LEGACY_TRACE' AS source
          FROM supplied_trace WHERE order_id IN (${ids}) AND mark_no IS NOT NULL GROUP BY 1, 2`)
      : Promise.resolve([] as SuppliedRow[]),
    has.marks
      ? db.$queryRaw<SuppliedRow[]>(sql`SELECT order_id AS "orderId", upper(btrim(mark_no)) AS mark, floor(coalesce(sum(pcs), 0))::int AS pieces, 'LEGACY_MARKS' AS source
          FROM order_supplied_marks WHERE order_id IN (${ids}) AND mark_no IS NOT NULL ${has.marksActive ? sql`AND coalesce(active, true)` : sql``} GROUP BY 1, 2`)
      : Promise.resolve([] as SuppliedRow[]),
  ]);
  return [...app, ...trace, ...marks].filter((r) => r.mark && Number(r.pieces) > 0);
}
