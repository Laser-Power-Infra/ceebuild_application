import 'server-only';
import { Prisma } from '@prisma/client';

const sql = Prisma.sql;
const NORM = (c: Prisma.Sql) => sql`regexp_replace(upper(coalesce(${c}, '')), '[^A-Z0-9]', '', 'g')`;
const UOM = (c: Prisma.Sql) => sql`upper(regexp_replace(coalesce(${c}, ''), '[^A-Za-z]', '', 'g'))`;

/**
 * Customer credit notes (T04) raised against the Tally sales invoices mapped to an order (Puja 23-12-2026,
 * UA25Y-00013: invoices for 9,365 stay sets, credit notes 13 / 14 for 4,800 – net 4,565). Matched by "against ref" =
 * voucher no.; the invoice's own share applies. A note without an invoice reference is never netted (not guessed).
 * 'gross' adds the invoice's own tax % (T04 amounts are before tax).
 */
export const creditNoteSum = (field: 'kg' | 'value' | 'gross', orderId: Prisma.Sql, asOn: Prisma.Sql | null = null) => sql`coalesce((
  SELECT sum(k.share * ${
    field === 'value'
      ? sql`abs(cn.amount)`
      : field === 'gross'
      ? sql`abs(cn.amount) * k.gross`
      : sql`CASE WHEN ${UOM(sql`cn.uom`)} IN ('KG', 'KGS', 'KILOGRAM', 'KILOGRAMS') THEN abs(cn.qty)
              WHEN ${UOM(sql`cn.uom`)} IN ('MT', 'MTS', 'TON', 'TONS', 'TONNE', 'TONNES') THEN abs(cn.qty) * 1000 END`
  })
  FROM (SELECT ${NORM(sql`cs.voucher_no`)} AS v, max(cl.share) AS share,
               1 + coalesce(sum(cs.tax_amount) / nullif(sum(cs.taxable_value), 0), 0) AS gross
          FROM tl_order_links cl JOIN tl_sales cs ON cs.id = cl.tl_row_id
         WHERE cl.tl_table = 'tl_sales' AND cl.order_id = ${orderId} AND coalesce(cs.voucher_type, '') NOT ILIKE '%credit%' AND coalesce(cs.voucher_no, '') <> ''
         GROUP BY 1) k
  JOIN tl_dr_cr_notes cn ON ${NORM(sql`cn.against_ref`)} = k.v
  WHERE coalesce(cn.note_type, cn.voucher_type, '') ILIKE '%credit%'${asOn ? sql` AND cn.voucher_date <= ${asOn}` : Prisma.empty}), 0)`;

/** Mapped Tally sales lines billed in SET / NOS / MTR …: they carry no weight. */
export const unweighedLines = (orderId: Prisma.Sql, asOn: Prisma.Sql | null = null) => sql`(
  SELECT count(*) FROM tl_order_links ul JOIN tl_sales us ON us.id = ul.tl_row_id
  WHERE ul.tl_table = 'tl_sales' AND ul.order_id = ${orderId} AND coalesce(us.voucher_type, '') NOT ILIKE '%credit%'
    AND coalesce(us.uom, '') <> '' AND ${UOM(sql`us.uom`)} NOT IN ('KG', 'KGS', 'KILOGRAM', 'KILOGRAMS', 'MT', 'MTS', 'TON', 'TONS', 'TONNE', 'TONNES')${asOn ? sql` AND us.voucher_date <= ${asOn}` : Prisma.empty})::int`;

/**
 * The same figures for ALL orders in one pass (lists: never one scan per order): order_id, kg, value, unweighed.
 * Use as a MATERIALIZED CTE.
 */
export const creditNetByOrder = (asOn: Prisma.Sql) => sql`(
  WITH k AS (
    SELECT cl.order_id, ${NORM(sql`cs.voucher_no`)} AS v, max(cl.share) AS share
      FROM tl_order_links cl JOIN tl_sales cs ON cs.id = cl.tl_row_id
     WHERE cl.tl_table = 'tl_sales' AND coalesce(cs.voucher_type, '') NOT ILIKE '%credit%' AND coalesce(cs.voucher_no, '') <> ''
     GROUP BY 1, 2),
  n AS (
    SELECT ${NORM(sql`cn.against_ref`)} AS v, sum(abs(cn.amount)) AS value,
           sum(CASE WHEN ${UOM(sql`cn.uom`)} IN ('KG', 'KGS', 'KILOGRAM', 'KILOGRAMS') THEN abs(cn.qty)
                    WHEN ${UOM(sql`cn.uom`)} IN ('MT', 'MTS', 'TON', 'TONS', 'TONNE', 'TONNES') THEN abs(cn.qty) * 1000 END) AS kg
      FROM tl_dr_cr_notes cn
     WHERE coalesce(cn.note_type, cn.voucher_type, '') ILIKE '%credit%' AND cn.voucher_date <= ${asOn}
     GROUP BY 1),
  c AS (SELECT k.order_id, sum(k.share * n.kg) AS kg, sum(k.share * n.value) AS value FROM k JOIN n ON n.v = k.v GROUP BY 1),
  u AS (
    SELECT ul.order_id, count(*)::int AS unweighed
      FROM tl_order_links ul JOIN tl_sales us ON us.id = ul.tl_row_id
     WHERE ul.tl_table = 'tl_sales' AND coalesce(us.voucher_type, '') NOT ILIKE '%credit%' AND us.voucher_date <= ${asOn}
       AND coalesce(us.uom, '') <> '' AND ${UOM(sql`us.uom`)} NOT IN ('KG', 'KGS', 'KILOGRAM', 'KILOGRAMS', 'MT', 'MTS', 'TON', 'TONS', 'TONNE', 'TONNES')
     GROUP BY 1)
  SELECT coalesce(c.order_id, u.order_id) AS order_id, coalesce(c.kg, 0) AS kg, coalesce(c.value, 0) AS value, coalesce(u.unweighed, 0) AS unweighed
    FROM c FULL JOIN u ON u.order_id = c.order_id)`;
