import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';

// Puja 20-12-2026: "dekho zara Sasaram se aur kaunsa planning match hua?" – report only, nothing changed.
const sql = Prisma.sql;
const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : '–');

export async function sasaramPlanningList(): Promise<string[]> {
  const out: string[] = [];
  const order = (await prisma.$queryRaw<{ id: number; po: string }[]>(sql`
    SELECT id, po_number AS po FROM orders WHERE regexp_replace(upper(po_number), '[^A-Z0-9]', '', 'g') LIKE '%UA26Y00011%' ORDER BY id LIMIT 1`))[0];
  if (!order) return ['Sasaram order not found'];
  // legacy orders linked to the app order OR written with the same PO no. (Sasaram's planning lines sit on those)
  const lgs = await prisma.$queryRaw<{ id: number; po_no: string | null; order_id: number | null }[]>(sql`
    SELECT id, po_no, order_id FROM lg_order WHERE order_id = ${order.id} OR regexp_replace(upper(coalesce(po_no, '')), '[^A-Z0-9]', '', 'g') LIKE '%UA26Y00011%'`);
  const lgIds = lgs.map((x) => x.id);
  out.push(`order ${order.po} (#${order.id}); legacy orders: ${lgs.map((l) => `#${l.id} "${l.po_no}" -> ${l.order_id ? `order #${l.order_id}` : 'not linked'}`).join(', ') || 'none'}`);
  if (!lgIds.length) return out;
  const plan = await prisma.$queryRaw<{ no: string; lines: number; via: string }[]>(sql`
    SELECT p.planning_no AS no, count(DISTINCT pl.lg_row_id)::int AS lines,
      CASE WHEN bool_or(po.lg_order_id IS NOT NULL) THEN 'planning-PO' ELSE 'line' END AS via
    FROM lg_planning p LEFT JOIN lg_planning_line pl ON pl.planning_id = p.id AND pl.lg_order_id IN (${Prisma.join(lgIds)})
    LEFT JOIN lg_planning_orders po ON po.planning_id = p.id AND po.lg_order_id IN (${Prisma.join(lgIds)})
    WHERE pl.lg_row_id IS NOT NULL OR po.lg_order_id IS NOT NULL GROUP BY 1 ORDER BY 1`);
  out.push(`planning nos on Sasaram (${plan.length}): ${plan.map((p) => `${p.no} (${p.lines} lines)`).join(', ') || 'none'}`);
  const mv = await prisma.$queryRaw<{ k: string; n: number; kg: number | null; d1: Date | null; d2: Date | null }[]>(sql`
    SELECT split_part(planning_key, '@', 1) AS k, count(*)::int AS n, sum(coalesce(kg_legacy, kg_std))::float AS kg, min(move_date) AS d1, max(move_date) AS d2
    FROM lg_movement_link WHERE lg_order_id IN (${Prisma.join(lgIds)}) GROUP BY 1 ORDER BY 1`);
  out.push(`movement by planning (${mv.length}): ${mv.map((m) => `${m.k || '(none)'} ${m.n} lines ${Math.round((m.kg ?? 0) / 100) / 10} t ${day(m.d1)}..${day(m.d2)}`).join('; ')}`.slice(0, 1500));
  const lots = await prisma.$queryRaw<{ no: string }[]>(sql`SELECT DISTINCT planning_no AS no FROM register_planning_lots WHERE order_id = ${order.id} ORDER BY 1`);
  out.push(`register lots: ${lots.map((l) => l.no).join(', ') || 'none'}`);
  const disp = await prisma.$queryRaw<{ k: string; n: number }[]>(sql`
    SELECT split_part(planning_key, '@', 1) AS k, count(*)::int AS n FROM lg_dispatch WHERE lg_order_id IN (${Prisma.join(lgIds)}) GROUP BY 1 ORDER BY 1`).catch(() => []);
  out.push(`dispatch by planning: ${disp.map((d) => `${d.k || '(none)'} ${d.n} lines`).join(', ') || 'none'}`);
  return out;
}

/** Puja 20-12-2026 "usi k sath map krna": the legacy order written with the same PO no. (UA26Y-00011) but on no app order is linked to Sasaram. */
export async function linkSasaramLegacyOrder(by: import('@/lib/auth/server').AuthUser): Promise<string[]> {
  const out: string[] = [];
  const order = (await prisma.$queryRaw<{ id: number; po: string }[]>(sql`
    SELECT id, po_number AS po FROM orders WHERE regexp_replace(upper(po_number), '[^A-Z0-9]', '', 'g') LIKE '%UA26Y00011%' ORDER BY id LIMIT 1`))[0];
  if (!order) return ['Sasaram order not found'];
  const lgs = await prisma.$queryRaw<{ id: number; po_no: string }[]>(sql`
    SELECT id, po_no FROM lg_order WHERE order_id IS NULL AND regexp_replace(upper(coalesce(po_no, '')), '[^A-Z0-9]', '', 'g') = 'UA26Y00011'`);
  for (const l of lgs) {
    await prisma.$executeRaw(sql`UPDATE lg_order SET order_id = ${order.id} WHERE id = ${l.id} AND order_id IS NULL`);
    await prisma.editLog.create({ data: { tableName: 'lg_order', recordId: l.id, fieldName: 'order_id', oldValue: null, newValue: `${order.id} (${order.po}) – same PO no. "${l.po_no}" (Puja 20-12-2026 "usi k sath map krna")`, userId: null, userName: by.name } });
  }
  out.push(`legacy orders linked to ${order.po}: ${lgs.map((l) => `#${l.id} "${l.po_no}"`).join(', ') || 'none'}`);
  const { sasaramBills } = await import('./sasaramBills');
  out.push(...(await sasaramBills(by)).filter((x) => x.startsWith('bills')));
  const { backwardMapping } = await import('./backwardMapping');
  out.push(...(await backwardMapping().catch((e: Error) => [`backward mapping: ${e.message}`])).slice(-6));
  return out;
}
