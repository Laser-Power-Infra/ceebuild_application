import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { poNoKeySql } from '@/lib/orders/poNumber';

// Rule 280 (Puja 20-12-2026 "planning wise order k against sare matches complete kro warna kaam pending hi dikhega"):
// the legacy loader linked a legacy order (lg_order) to an app order only if that app order existed on the day of the
// load. Orders booked later (e.g. Sasaram UA26Y-00011, lg_order #80) kept their planning, movement and dispatch on
// "no order", so the work showed pending. Daily + once: every lg_order on no app order whose PO no. (or one of its
// spellings) is EXACTLY one app order's PO no. (poNoKey) is linked; two app orders = reported, never guessed.

const sql = Prisma.sql;

export async function linkLegacyOrdersByPo(byName: string, dry = false): Promise<{ linked: string[]; twoOrders: string[]; noOrder: number }> {
  const key = Prisma.raw(poNoKeySql('o.po_number'));
  const k2 = Prisma.raw(poNoKeySql('s.sp'));
  const rows = await prisma.$queryRaw<{ id: number; po_no: string; ids: number[]; pos: string[] }[]>(sql`
    WITH sp AS (
      SELECT l.id, l.po_no, unnest(array_append(coalesce(l.po_spellings, '{}'), l.po_no)) AS sp
      FROM lg_order l WHERE l.order_id IS NULL AND l.is_po_number
    ), m AS (
      SELECT DISTINCT s.id, s.po_no, o.id AS oid, o.po_number FROM sp s JOIN orders o ON ${key} = ${k2}
      WHERE length(${k2}) >= 6
    )
    SELECT id, po_no, array_agg(DISTINCT oid) AS ids, array_agg(DISTINCT po_number) AS pos FROM m GROUP BY 1, 2 ORDER BY 1`);
  const linked: string[] = [], twoOrders: string[] = [];
  for (const r of rows) {
    if (r.ids.length !== 1) { twoOrders.push(`#${r.id} "${r.po_no}" → ${r.pos.join(' / ')}`); continue; }
    linked.push(`#${r.id} "${r.po_no}" → ${r.pos[0]}`);
    if (dry) continue;
    const n = await prisma.$executeRaw(sql`UPDATE lg_order SET order_id = ${r.ids[0]}, link_status = 'LINKED_APP_ORDER', updated_at = now() WHERE id = ${r.id} AND order_id IS NULL`);
    if (n) await prisma.editLog.create({ data: { tableName: 'lg_order', recordId: r.id, fieldName: 'order_id', oldValue: null, newValue: `${r.ids[0]} (${r.pos[0]}) – same PO no. as the legacy order "${r.po_no}" (rule 280)`, userId: null, userName: byName } });
  }
  const left = await prisma.$queryRaw<{ n: number }[]>(sql`SELECT count(*)::int AS n FROM lg_order WHERE order_id IS NULL`);
  return { linked, twoOrders, noOrder: (left[0]?.n ?? 0) };
}

/** Report (Puja 20-12-2026 "number kaun kaun sa mila"): legacy orders linked by rule 280 and those still on no app order. */
export async function lgOrderLinkReport(): Promise<string[]> {
  const linked = await prisma.$queryRaw<{ po: string; client: string | null; plans: string | null }[]>(sql`
    SELECT l.po_no AS po, left(coalesce(o.client, l.client, ''), 20) AS client, array_to_string(l.planning_nos, ' ') AS plans
    FROM "edit-logs" e JOIN lg_order l ON l.id = e.record_id LEFT JOIN orders o ON o.id = l.order_id
    WHERE e.table_name = 'lg_order' AND e.field_name = 'order_id' AND e.new_value LIKE '%rule 280%' ORDER BY l.po_no`).catch(async () => prisma.$queryRaw<{ po: string; client: string | null; plans: string | null }[]>(sql`
    SELECT l.po_no AS po, left(coalesce(l.client, ''), 20) AS client, array_to_string(l.planning_nos, ' ') AS plans
    FROM "edit-logs" e JOIN lg_order l ON l.id = e.record_id WHERE e.table_name = 'lg_order' AND e.field_name = 'order_id' AND e.new_value LIKE '%rule 280%' ORDER BY l.po_no`)).catch(() => []);
  const left = await prisma.$queryRaw<{ po: string; client: string | null; plans: string | null; lines: number; disp: number }[]>(sql`
    SELECT po_no AS po, left(coalesce(client, ''), 25) AS client, array_to_string(planning_nos, ' ') AS plans, planning_lines AS lines, dispatch_lines AS disp
    FROM lg_order WHERE order_id IS NULL ORDER BY po_no`);
  const out: string[] = [];
  const head: string[] = [`LINKED ${linked.length}`];
  const fmt = (r: { po: string; client: string | null; plans: string | null }) => `${r.po} (${r.client ?? ''}; planning ${r.plans || '–'})`;
  let buf = '';
  for (const r of linked) { const x = fmt(r); if ((buf + x).length > 900) { out.push(buf); buf = ''; } buf += (buf ? '; ' : '') + x; }
  if (buf) out.push(buf);
  out.unshift(...head);
  // candidates for the unlinked ones: PO key one inside the other, Tally order ref alias, same client + planning on an app order
  const cands = await prisma.$queryRaw<{ po: string; cand: string | null }[]>(sql`
    SELECT l.po_no AS po, string_agg(DISTINCT o.po_number || ' [' || coalesce(o.client, '') || ']', ' / ') AS cand
    FROM lg_order l
    LEFT JOIN orders o ON length(${Prisma.raw(poNoKeySql('l.po_no'))}) >= 5 AND (
      ${Prisma.raw(poNoKeySql('o.po_number'))} LIKE '%' || ${Prisma.raw(poNoKeySql('l.po_no'))} || '%'
      OR (length(${Prisma.raw(poNoKeySql('o.po_number'))}) >= 6 AND ${Prisma.raw(poNoKeySql('l.po_no'))} LIKE '%' || ${Prisma.raw(poNoKeySql('o.po_number'))} || '%')
      OR o.id IN (SELECT a.order_id FROM order_ref_aliases a WHERE a.alias_key = ${Prisma.raw(poNoKeySql('l.po_no'))})
      OR (l.tally_so_no IS NOT NULL AND o.id IN (SELECT a.order_id FROM order_ref_aliases a WHERE a.alias_key = ${Prisma.raw(poNoKeySql('l.tally_so_no'))})))
    WHERE l.order_id IS NULL GROUP BY 1`).catch(() => []);
  const cOf = new Map(cands.map((c) => [c.po, c.cand]));
  out.unshift(`NOT LINKED ${left.length}: ${left.map((r) => `${r.po} (${r.client ?? ''}; planning ${r.plans || '–'}; ${r.lines} plan lines, ${r.disp} dispatch lines; app candidates: ${cOf.get(r.po) ?? 'none'})`).join('; ')}`);
  return out;
}
