import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';

// Puja 20-12-2026: "har planning ka link sheet bhi tha legacy k data m" – every place planning CPL0000081 (117 / 118 / 123) is written. Report only.
const sql = Prisma.sql;
export async function cpl81Report(): Promise<string[]> {
  const out: string[] = [];
  const po = await prisma.$queryRaw<{ po: string | null; n: number }[]>(sql`SELECT pl.po_raw AS po, count(*)::int AS n FROM lg_planning_line pl JOIN lg_planning p ON p.id = pl.planning_id WHERE p.planning_no LIKE '%0000081' GROUP BY 1`);
  out.push(`planning lines PO cell: ${po.map((p) => `"${p.po}" ${p.n}`).join('; ') || 'none'}`);
  const mc = await prisma.$queryRaw<{ po: string; mc: string | null; qty: number | null; d: string | null }[]>(sql`SELECT o.po_no AS po, m.mc_no AS mc, m.mc_qty::float AS qty, m.mc_date_raw AS d FROM lg_order_mc m JOIN lg_order o ON o.id = m.lg_order_id WHERE m.planning_no LIKE '%0000081'`).catch(() => []);
  out.push(`MC rows: ${mc.map((m) => `${m.po} MC ${m.mc} qty ${m.qty} ${m.d ?? ''}`).join('; ') || 'none'}`);
  const lots = await prisma.$queryRaw<{ no: string; po: string; order_id: number | null }[]>(sql`SELECT planning_no AS no, po_number AS po, order_id FROM register_planning_lots WHERE planning_no LIKE '%0000081'`).catch(() => []);
  out.push(`register lots: ${lots.map((l) => `${l.no} PO ${l.po}${l.order_id ? ` #${l.order_id}` : ''}`).join('; ') || 'none'}`);
  const tabs = await prisma.$queryRaw<{ f: string; t: string; n: number; sample: string }[]>(sql`
    SELECT source_file AS f, source_tab AS t, count(*)::int AS n, left(min(vals::text), 400) AS sample FROM lg_row
    WHERE vals::text ~ '0000081|PLANNING NO[^0-9]{0,6}81[^0-9]' GROUP BY 1, 2 ORDER BY 3 DESC LIMIT 12`);
  for (const r of tabs) out.push(`ROWS ${r.f} / ${r.t}: ${r.n} – ${r.sample.replace(/\s+/g, ' ')}`);
  const reg = await prisma.$queryRaw<{ po: string | null; n: number }[]>(sql`SELECT coalesce(l.po_number, '') AS po, count(*)::int AS n FROM register_lines l JOIN register_planning_lots t ON t.id = l.lot_id WHERE t.planning_no LIKE '%0000081' GROUP BY 1`).catch(() => []);
  out.push(`register lines by PO: ${reg.map((r) => `"${r.po}" ${r.n}`).join('; ') || 'none'}`);
  return out;
}

/** The planning register tabs (link sheet) rows of CPL0000081, field by field. */
export async function cpl81LinkRows(): Promise<string[]> {
  const rows = await prisma.$queryRaw<{ t: string; v: string }[]>(sql`
    SELECT source_tab AS t, vals::text AS v FROM lg_row
    WHERE source_file LIKE 'S4%' AND vals::text LIKE '%CPL0000081%' ORDER BY source_tab, source_row LIMIT 40`);
  const tabs = await prisma.$queryRaw<{ t: string; n: number }[]>(sql`SELECT source_tab AS t, count(*)::int AS n FROM lg_row WHERE source_file LIKE 'S4%' GROUP BY 1`);
  const out = [`S4 tabs: ${tabs.map((x) => `${x.t} (${x.n})`).join(', ')}`];
  for (const r of rows) out.push(`${r.t}: ${r.v.replace(/\s+/g, ' ').slice(0, 330)}`);
  return out;
}
