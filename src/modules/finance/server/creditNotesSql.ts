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
