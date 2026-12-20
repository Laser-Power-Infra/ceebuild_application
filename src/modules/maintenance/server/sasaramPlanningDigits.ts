import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';

// Puja 20-12-2026: "last digits check kro, kisi no se match jrur krega" – planning nos. 104 / 105 (Sasaram UA26Y-00011)
// are written with a prefix / other digits in the legacy sheets. Every legacy planning no. whose digits END in 104 or
// 105 is listed; the lines of those not yet on any order go to Sasaram, those on another order are only reported.

const BY = 'Puja Agarwal statement 20-12-2026 (entered by system)';
const sql = Prisma.sql;
const RE = '(104|105)$';

export async function sasaramPlanningDigits(): Promise<string[]> {
  const out: string[] = [];
  const order = (await prisma.$queryRaw<{ id: number; po: string }[]>(sql`
    SELECT id, po_number AS po FROM orders WHERE regexp_replace(upper(po_number), '[^A-Z0-9]', '', 'g') LIKE '%UA26Y00011%' ORDER BY id LIMIT 1`))[0];
  if (!order) return ['Sasaram order not found'];
  const lg = (await prisma.$queryRaw<{ id: number }[]>(sql`SELECT id FROM lg_order WHERE order_id = ${order.id} ORDER BY id LIMIT 1`))[0];
  const digits = (col: string) => Prisma.raw(`regexp_replace(${col}, '[^0-9]', '', 'g') ~ '${RE}'`);

  // 1. every place a planning no. is written
  const plans = await prisma.$queryRaw<{ no: string; lines: number; orders: string | null }[]>(sql`
    SELECT p.planning_no AS no, count(pl.lg_row_id)::int AS lines, string_agg(DISTINCT o.po_no, ', ') AS orders
    FROM lg_planning p LEFT JOIN lg_planning_line pl ON pl.planning_id = p.id LEFT JOIN lg_order o ON o.id = pl.lg_order_id
    WHERE ${digits('p.planning_no')} GROUP BY 1 ORDER BY 1`);
  out.push(`legacy planning nos ending 104/105: ${plans.map((p) => `"${p.no}" ${p.lines} lines${p.orders ? ` [${p.orders}]` : ''}`).join('; ') || 'none'}`);
  const moveKeys = await prisma.$queryRaw<{ k: string; n: number; kg: number | null; d1: Date | null; d2: Date | null; party: string | null; orders: string | null }[]>(sql`
    SELECT split_part(m.planning_key, '@', 1) AS k, count(*)::int AS n, sum(coalesce(m.kg_legacy, m.kg_std))::float AS kg, min(m.move_date) AS d1, max(m.move_date) AS d2,
      string_agg(DISTINCT m.party_raw, ', ') AS party, string_agg(DISTINCT o.po_no, ', ') AS orders
    FROM lg_movement_link m LEFT JOIN lg_order o ON o.id = m.lg_order_id
    WHERE ${digits("split_part(m.planning_key, '@', 1)")} GROUP BY 1 ORDER BY 1`);
  const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : '–');
  out.push(`movement planning keys ending 104/105: ${moveKeys.map((m) => `"${m.k}" ${m.n} lines ${Math.round(m.kg ?? 0)} kg ${day(m.d1)}..${day(m.d2)} (${(m.party ?? '').slice(0, 60)})${m.orders ? ` [${m.orders}]` : ''}`).join('; ') || 'none'}`);
  const disp = await prisma.$queryRaw<{ k: string; n: number; po: string | null }[]>(sql`
    SELECT split_part(planning_key, '@', 1) AS k, count(*)::int AS n, string_agg(DISTINCT coalesce(po_raw, suggested_po), ', ') AS po
    FROM lg_dispatch WHERE ${digits("split_part(planning_key, '@', 1)")} GROUP BY 1 ORDER BY 1`);
  out.push(`dispatch planning keys ending 104/105: ${disp.map((d) => `"${d.k}" ${d.n} lines${d.po ? ` (PO ${d.po.slice(0, 80)})` : ''}`).join('; ') || 'none'}`);
  const lots = await prisma.$queryRaw<{ id: number; no: string; po: string; order_id: number | null }[]>(sql`
    SELECT id, planning_no AS no, po_number AS po, order_id FROM register_planning_lots WHERE ${digits('planning_no')}`);
  out.push(`register lots ending 104/105: ${lots.map((l) => `"${l.no}" PO ${l.po}${l.order_id ? ` (order #${l.order_id})` : ''}`).join('; ') || 'none'}`);
  const app = await prisma.$queryRaw<{ t: string; n: number }[]>(sql`
    SELECT 'inspection_calls' AS t, count(*)::int AS n FROM inspection_calls WHERE ${digits('planning_no')}`).catch(() => []);
  out.push(`app inspection calls with such a planning no: ${app[0]?.n ?? 0}`);

  // 2. link what is on no order yet
  if (lg) {
    const m = await prisma.$executeRaw(sql`UPDATE lg_movement_link SET lg_order_id = ${lg.id}, updated_at = now() WHERE ${digits("split_part(planning_key, '@', 1)")} AND lg_order_id IS NULL`);
    const pl = await prisma.$executeRaw(sql`UPDATE lg_planning_line SET lg_order_id = ${lg.id}, updated_at = now()
      WHERE lg_order_id IS NULL AND planning_id IN (SELECT id FROM lg_planning WHERE ${digits('planning_no')})`);
    const rl = await prisma.$executeRaw(sql`UPDATE register_planning_lots SET order_id = ${order.id} WHERE order_id IS NULL AND ${digits('planning_no')}`);
    await prisma.editLog.create({ data: { tableName: 'lg_movement_link', recordId: lg.id, fieldName: 'planning ending 104/105 → Sasaram', oldValue: null, newValue: `${m} movement line(s), ${pl} planning line(s), ${rl} register lot(s) without an order → ${order.po}`, userId: null, userName: BY } });
    out.push(`linked now (were on no order): movement ${m}, planning lines ${pl}, register lots ${rl}`);
    if (m || pl || rl) {
      const { backwardMapping } = await import('./backwardMapping');
      out.push(...(await backwardMapping().catch((e: Error) => [`backward mapping: ${e.message}`])).slice(-6));
    }
  }
  return out;
}
