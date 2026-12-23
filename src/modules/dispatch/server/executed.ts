import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { executedOf } from '@/lib/dispatch/executed';
import { creditNoteSum, unweighedLines } from '@/modules/finance/server/creditNotesSql';

const sql = Prisma.sql;

/**
 * Executed qty / value of one order (Puja 06-12-2026): Tally sales invoices mapped to it (tl_order_links tl_sales,
 * shares applied, less the credit notes raised against them) + material out before the first Tally sales voucher. Material out from the
 * app dispatch entries is returned apart (outKg) – it is not executed by itself.
 */
export async function orderExecuted(orderId: number) {
  const r = await prisma
    .$queryRaw<{ tally_from: Date | null; tally_kg: number | null; tally_value: number | null; invoices: number; unweighed: number; out_kg: number | null; lg_out_kg: number | null; pre_kg: number | null }[]>(sql`
      WITH tf AS (SELECT min(voucher_date) AS d FROM tl_sales)
      SELECT (SELECT d FROM tf) AS tally_from,
        (SELECT sum(l.share * CASE
            WHEN upper(regexp_replace(coalesce(s.uom, ''), '[^A-Za-z]', '', 'g')) IN ('KG', 'KGS', 'KILOGRAM', 'KILOGRAMS') THEN s.qty
            WHEN upper(regexp_replace(coalesce(s.uom, ''), '[^A-Za-z]', '', 'g')) IN ('MT', 'MTS', 'TON', 'TONS', 'TONNE', 'TONNES') THEN s.qty * 1000 END)
           FROM tl_order_links l JOIN tl_sales s ON s.id = l.tl_row_id
           WHERE l.tl_table = 'tl_sales' AND l.order_id = ${orderId} AND coalesce(s.voucher_type, '') NOT ILIKE '%credit%')::float - ${creditNoteSum('kg', sql`${orderId}`)}::float AS tally_kg,
        (SELECT sum(l.share * s.taxable_value) FROM tl_order_links l JOIN tl_sales s ON s.id = l.tl_row_id
           WHERE l.tl_table = 'tl_sales' AND l.order_id = ${orderId} AND coalesce(s.voucher_type, '') NOT ILIKE '%credit%')::float - ${creditNoteSum('value', sql`${orderId}`)}::float AS tally_value,
        (SELECT count(DISTINCT s.guid) FROM tl_order_links l JOIN tl_sales s ON s.id = l.tl_row_id
           WHERE l.tl_table = 'tl_sales' AND l.order_id = ${orderId} AND coalesce(s.voucher_type, '') NOT ILIKE '%credit%')::int AS invoices,
        ${unweighedLines(sql`${orderId}`)} AS unweighed,
        (SELECT sum(coalesce(ld.kg_std, ld.kg_legacy)) FROM lg_v_dispatch ld JOIN lg_order lo ON lo.id = ld.eff_lg_order_id WHERE lo.order_id = ${orderId})::float AS lg_out_kg,
        (SELECT sum(x.wt_kg) FROM dispatches x WHERE x.order_id = ${orderId})::float AS out_kg,
        (SELECT sum(x.wt_kg) FROM dispatches x WHERE x.order_id = ${orderId} AND x.dispatch_date < coalesce((SELECT d FROM tf), DATE '1900-01-01'))::float AS pre_kg`)
    .catch(() => null);
  const x = r?.[0];
  if (!x) return null;
  const tallyFrom = x.tally_from ? x.tally_from.toISOString().slice(0, 10) : null;
  // Weight of SET / NOS bills: app dispatch entries or the legacy dispatch sheet, whichever is higher (as Pending orders).
  const outAll = Math.max(x.out_kg ?? 0, x.unweighed > 0 ? (x.lg_out_kg ?? 0) : 0);
  const ex = executedOf({ tallyFrom, tallyKg: x.tally_kg, preTallyOutKg: x.pre_kg, outKg: outAll, unweighedLines: x.unweighed });
  return { kg: ex.kg, source: ex.source, label: ex.label, value: tallyFrom ? (x.tally_value ?? 0) : null, invoices: x.invoices, outKg: outAll, tallyFrom };
}
