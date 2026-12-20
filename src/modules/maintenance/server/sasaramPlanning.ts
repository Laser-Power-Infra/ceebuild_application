import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import type { AuthUser } from '@/lib/auth/server';

// Puja 20-12-2026: "planning no 104 and 105 was against the Sasaram" (PO UA26Y-00011, docket CEE-000522). The legacy
// planning lines, the planning register lots and the legacy dispatch lines of these planning nos. go to that order;
// every change in edit_logs (old value kept), then the backward mapping runs again.

const BY = 'Puja Agarwal statement 20-12-2026 (entered by system)';
const USER = { id: 0, username: 'system', name: BY, role: 'Admin' } as AuthUser;
const PLANNING = ['104', '105'];
const sql = Prisma.sql;

export async function sasaramPlanning(): Promise<string[]> {
  const out: string[] = [];
  const order = (await prisma.$queryRaw<{ id: number; po: string; client: string }[]>(sql`
    SELECT id, po_number AS po, client FROM orders WHERE regexp_replace(upper(po_number), '[^A-Z0-9]', '', 'g') LIKE '%UA26Y00011%' ORDER BY id LIMIT 1`))[0];
  if (!order) return ['Sasaram order UA26Y-00011 not found – nothing changed'];
  out.push(`order #${order.id} ${order.po}`);
  const log = (table: string, id: number, field: string, oldV: string | null, newV: string) =>
    prisma.editLog.create({ data: { tableName: table, recordId: id, fieldName: field, oldValue: oldV, newValue: newV.slice(0, 5000), userId: null, userName: BY } });

  // Legacy order of the PO (created when the legacy data has none).
  const key = order.po.toUpperCase().replace(/[^A-Z0-9]/g, '');
  let lg = (await prisma.$queryRaw<{ id: number; order_id: number | null }[]>(sql`SELECT id, order_id FROM lg_order WHERE po_key = ${key} LIMIT 1`))[0];
  if (!lg) {
    lg = (await prisma.$queryRaw<{ id: number; order_id: number | null }[]>(sql`
      INSERT INTO lg_order (po_key, po_no, client, label, order_id, link_status, sources, planning_nos)
      VALUES (${key}, ${order.po}, ${order.client}, ${`${order.po} – ${order.client} (Sasaram)`}, ${order.id}, 'LINKED_APP_ORDER', ARRAY['PUJA_20122026'], ${PLANNING}::text[])
      RETURNING id, order_id`))[0];
    out.push(`legacy order created #${lg.id}`);
    await log('lg_order', lg.id, 'ALL_FIELDS', 'NONE (New Record)', `legacy order for ${order.po}, planning ${PLANNING.join(' / ')}`);
  } else {
    await prisma.$executeRaw(sql`UPDATE lg_order SET order_id = coalesce(order_id, ${order.id}), link_status = 'LINKED_APP_ORDER',
      planning_nos = (SELECT array_agg(DISTINCT x) FROM unnest(planning_nos || ${PLANNING}::text[]) x), updated_at = now() WHERE id = ${lg.id}`);
    out.push(`legacy order #${lg.id} linked`);
  }

  // The planning nos. are only on the movement / dispatch lines (planning_key "104@…"): add them to the planning list.
  for (const no of PLANNING) await prisma.$executeRaw(sql`INSERT INTO lg_planning (planning_no) VALUES (${no}) ON CONFLICT (planning_no) DO NOTHING`);
  const plans = await prisma.$queryRaw<{ id: number; no: string }[]>(sql`SELECT id, planning_no AS no FROM lg_planning WHERE btrim(planning_no) = ANY(${PLANNING}::text[])`);
  out.push(`legacy planning nos found: ${plans.map((p) => p.no).join(', ') || 'none'}`);
  for (const p of plans) {
    await prisma.$executeRaw(sql`INSERT INTO lg_planning_orders (planning_id, lg_order_id, source) VALUES (${p.id}, ${lg.id}, 'PUJA_20122026') ON CONFLICT DO NOTHING`);
    const lines = await prisma.$queryRaw<{ lg_row_id: string; lg_order_id: number | null }[]>(sql`SELECT lg_row_id::text, lg_order_id FROM lg_planning_line WHERE planning_id = ${p.id}`);
    const other = lines.filter((l) => l.lg_order_id !== null && l.lg_order_id !== lg.id);
    await prisma.$executeRaw(sql`UPDATE lg_planning_line SET lg_order_id = ${lg.id}, updated_at = now() WHERE planning_id = ${p.id} AND lg_order_id IS DISTINCT FROM ${lg.id}`);
    await log('lg_planning_line', p.id, `planning ${p.no} → order`, other.length ? `${other.length} line(s) were on legacy orders ${[...new Set(other.map((o) => o.lg_order_id))].join(', ')}` : null, `${lines.length} planning line(s) → ${order.po}`);
    out.push(`planning ${p.no}: ${lines.length} line(s) → ${order.po}${other.length ? ` (${other.length} moved from other legacy orders)` : ''}`);
  }

  // Planning register lots (REGISTER_2811) of these planning nos.
  const lots = await prisma.$queryRaw<{ id: number; no: string; po: string; order_id: number | null }[]>(sql`
    SELECT id, planning_no AS no, po_number AS po, order_id FROM register_planning_lots WHERE btrim(planning_no) = ANY(${PLANNING}::text[])`);
  for (const l of lots) {
    if (l.order_id === order.id) continue;
    await prisma.$executeRaw(sql`UPDATE register_planning_lots SET order_id = ${order.id} WHERE id = ${l.id}`);
    await prisma.$executeRaw(sql`UPDATE register_lines SET order_id = ${order.id} WHERE lot_id = ${l.id}`);
    await log('register_planning_lots', l.id, 'order_id', l.order_id === null ? null : String(l.order_id), `${order.id} (${order.po}) – planning ${l.no}, sheet PO "${l.po}"`);
  }
  out.push(`register lots: ${lots.length} (${lots.map((l) => `${l.no}/${l.po}`).join(', ') || 'none'})`);

  // Material movement lines (S1) of these planning nos. without an order.
  const keyRe = `^(${PLANNING.join('|')})@`;
  const moves = await prisma.$queryRaw<{ n: number; kg: number | null; other: number }[]>(sql`
    SELECT count(*)::int AS n, sum(coalesce(kg_legacy, kg_std))::float AS kg, count(*) FILTER (WHERE lg_order_id IS NOT NULL AND lg_order_id <> ${lg.id})::int AS other
    FROM lg_movement_link WHERE planning_key ~ ${keyRe}`);
  const moved = await prisma.$executeRaw(sql`UPDATE lg_movement_link SET lg_order_id = ${lg.id}, updated_at = now() WHERE planning_key ~ ${keyRe} AND lg_order_id IS NULL`);
  await log('lg_movement_link', lg.id, 'lg_order_id', null, `${moved} movement line(s) of planning ${PLANNING.join(' / ')} → ${order.po}`);
  out.push(`movement lines of planning ${PLANNING.join('/')}: ${moves[0]?.n ?? 0} (${Math.round(moves[0]?.kg ?? 0)} kg), ${moved} linked now, ${moves[0]?.other ?? 0} already on another legacy order (left)`);
  // Legacy dispatch lines of these planning nos. still waiting for a PO.
  const disp = await prisma.$queryRaw<{ id: string }[]>(sql`
    SELECT d.lg_row_id::text AS id FROM lg_v_dispatch d JOIN lg_dispatch x ON x.lg_row_id = d.lg_row_id LEFT JOIN lg_planning_line pl ON pl.lg_row_id = x.planning_lg_row_id
    WHERE (pl.planning_id = ANY(${plans.map((p) => p.id)}::int[]) OR x.planning_key ~ ${keyRe}) AND d.status = 'PO_TO_BE_UPDATED' AND d.confirmed_po IS NULL`).catch(() => []);
  if (disp.length) {
    const { confirmPos } = await import('@/modules/legacy/server/poConfirm');
    const r: { saved: number; errors?: string[] } = await confirmPos(disp.map((d) => ({ lgRowId: d.id, mode: 'ENTERED', po: order.po })), USER).catch((e: Error) => ({ saved: 0, errors: [e.message] }));
    out.push(`legacy dispatch lines: ${r.saved} of ${disp.length} took ${order.po}${r.errors?.length ? ` (${r.errors[0]})` : ''}`);
  } else out.push('legacy dispatch lines waiting for a PO: none');

  const { backwardMapping } = await import('./backwardMapping');
  out.push(...(await backwardMapping().catch((e: Error) => [`backward mapping: ${e.message}`])).slice(-6));
  return out;
}
