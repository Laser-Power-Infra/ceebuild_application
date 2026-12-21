// Legacy daily operations 2025 -> orders by GI challan (Puja 21-12-2026 "k"). The old sheet's planning nos. are not the
// S4 register's, so the order comes from the GI challan on the row: the same challan no. (spaces / case ignored) on an
// app galvanising challan (galv_challans.order_id) or a legacy GAL movement (lg_movement_link -> lg_order.order_id),
// only when that challan belongs to exactly one order. All process rows of the same sheet line (planning@…@mark@section
// @length key) then take that order, only when its challans point to one order. Rows already linked are kept.
import { Prisma } from '@prisma/client';

export async function linkDailyOpsByChallan(): Promise<string[]> {
  const { prisma } = await import('@/lib/prisma');
  const n = await prisma.$executeRaw(Prisma.sql`
    WITH ch AS (
      SELECT k, min(o) AS o, count(DISTINCT o) AS n, string_agg(DISTINCT src, ', ') AS src FROM (
        SELECT upper(regexp_replace(challan_no, '\\s+', '', 'g')) AS k, order_id AS o, 'app GI challan' AS src FROM galv_challans WHERE challan_no IS NOT NULL
        UNION ALL
        SELECT upper(regexp_replace(s.voucher_no, '\\s+', '', 'g')), tol.order_id, 'Tally sales invoice'
          FROM tl_sales s JOIN tl_order_links tol ON tol.tl_table = 'tl_sales' AND tol.tl_row_id = s.id
         WHERE s.voucher_no IS NOT NULL AND coalesce(s.voucher_type, '') !~* 'credit'
        UNION ALL
        SELECT upper(regexp_replace(m.challan_no, '\\s+', '', 'g')), lo.order_id, 'legacy GAL movement'
          FROM lg_movement_link m JOIN lg_order lo ON lo.id = m.lg_order_id
         WHERE m.challan_no IS NOT NULL AND lo.order_id IS NOT NULL AND (m.process ILIKE 'GAL%' OR m.move_type ILIKE '%GAL%')
      ) x WHERE k <> '' GROUP BY k
    ),
    hit AS (
      SELECT split_part(d.row_key, '|', 2) AS line, ch.o, d.challan_no, ch.src
        FROM lg_daily_operation d JOIN ch ON ch.k = upper(regexp_replace(d.challan_no, '\\s+', '', 'g')) AND ch.n = 1
       WHERE d.process IN ('GAL_OUT', 'GAL_IN', 'SALE') AND d.challan_no IS NOT NULL
    ),
    one AS (
      SELECT line, min(o) AS o, string_agg(DISTINCT challan_no, ', ') AS chs, string_agg(DISTINCT src, ', ') AS src FROM hit GROUP BY line HAVING count(DISTINCT o) = 1
    )
    UPDATE lg_daily_operation d SET order_id = one.o, link_basis = 'challan / bill ' || one.chs || ' (' || one.src || ')'
      FROM one WHERE split_part(d.row_key, '|', 2) = one.line AND d.order_id IS NULL`);
  const s = await prisma.$queryRaw<{ lines: number; rows: number; orders: number; challans: number }[]>(Prisma.sql`
    SELECT count(DISTINCT split_part(row_key, '|', 2))::int AS lines, count(*)::int AS rows, count(DISTINCT order_id)::int AS orders,
           (SELECT count(DISTINCT challan_no)::int FROM lg_daily_operation WHERE challan_no IS NOT NULL AND process IN ('GAL_OUT', 'GAL_IN', 'SALE')) AS challans
      FROM lg_daily_operation WHERE order_id IS NOT NULL`);
  const r = s[0];
  return [`${n} process rows linked now; in all ${r.rows} rows / ${r.lines} sheet lines on ${r.orders} orders, from ${r.challans} GI challans / sale bills on the sheet`];
}

/** Report: why the sheet's GI challans find no order – what the same challan looks like in each source. */
export async function dailyOpsChallanReport(): Promise<string[]> {
  const { prisma } = await import('@/lib/prisma');
  const chs = await prisma.$queryRaw<{ c: string; d: string; n: number }[]>(Prisma.sql`
    SELECT challan_no AS c, to_char(min(op_date), 'YYYY-MM-DD') AS d, count(*)::int AS n FROM lg_daily_operation
     WHERE challan_no IS NOT NULL AND process IN ('GAL_OUT', 'GAL_IN') GROUP BY challan_no ORDER BY 2`);
  const out: string[] = [];
  for (const ch of chs) {
    const num = (ch.c.match(/(\d+)\s*$/) ?? [])[1] ?? '';
    const lg = await prisma.$queryRaw<{ c: string; d: string; p: string | null; lo: number | null; o: number | null }[]>(Prisma.sql`
      SELECT m.challan_no AS c, to_char(m.move_date, 'YYYY-MM-DD') AS d, m.process AS p, m.lg_order_id AS lo, lo.order_id AS o
        FROM lg_movement_link m LEFT JOIN lg_order lo ON lo.id = m.lg_order_id
       WHERE m.challan_no IS NOT NULL AND (upper(m.challan_no) = upper(${ch.c}) OR (${num} <> '' AND m.challan_no ~ ('(^|\\D)' || ${num} || '$') AND m.move_date BETWEEN ${ch.d}::date - 10 AND ${ch.d}::date + 10))
       LIMIT 4`);
    const app = await prisma.$queryRaw<{ c: string; o: number }[]>(Prisma.sql`
      SELECT challan_no AS c, order_id AS o FROM galv_challans WHERE upper(challan_no) = upper(${ch.c}) OR (${num} <> '' AND challan_no ~ ('(^|\\D)' || ${num} || '$') AND challan_date BETWEEN ${ch.d}::date - 10 AND ${ch.d}::date + 10) LIMIT 3`);
    const gate = await prisma.$queryRaw<{ n: number }[]>(Prisma.sql`SELECT count(*)::int AS n FROM gate_inward_lines WHERE upper(challan_no) = upper(${ch.c})`);
    out.push(`${ch.c} (${ch.d}, ${ch.n} rows): legacy ${lg.map((x) => `${x.c}/${x.d}/${x.p}/lgo ${x.lo ?? '–'}/order ${x.o ?? '–'}`).join('; ') || 'none'} | app ${app.map((x) => `${x.c}/order ${x.o}`).join('; ') || 'none'} | gate OUT ${gate[0]?.n ?? 0}`);
  }
  return out.length ? out : ['no challans'];
}
