import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { poNoKeySql } from '@/lib/orders/poNumber';

// Puja 20-12-2026: "line items se match krk map krdo, 117/118 to Sasaram ka hi tha". The legacy order
// "117, 118/123/PR/NBPDCL/2025" (planning CPL0000081) holds three POs in one cell. Each planning line is compared with the
// BOM pieces of Sasaram UA26Y-00011 and of the app order 123/PR/NBPDCL/2025: same mark + section + length (±2 mm) wins,
// else same section + length. A line that fits only Sasaram goes to Sasaram (its movement / dispatch lines follow);
// a line that fits only 123 stays and the legacy order is linked to 123 when nothing on it is unclear. Both / none = reported.

const sql = Prisma.sql;
type Piece = { mark: string | null; sec: string | null; len: number | null };
const norm = (s: string | null) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

function fit(l: Piece, ps: Piece[]): number {
  let best = 0;
  for (const p of ps) {
    if (!l.sec || norm(p.sec) !== norm(l.sec)) continue;
    const lenOk = l.len !== null && p.len !== null && Math.abs(Number(p.len) - Number(l.len)) <= 2;
    if (!lenOk) continue;
    best = Math.max(best, l.mark && norm(p.mark) === norm(l.mark) ? 2 : 1);
  }
  return best;
}

export async function kgnSplit(byName: string): Promise<string[]> {
  const out: string[] = [];
  const order = async (key: string) => (await prisma.$queryRaw<{ id: number; po: string }[]>(sql`SELECT id, po_number AS po FROM orders WHERE ${Prisma.raw(poNoKeySql('po_number'))} = ${key} ORDER BY id LIMIT 1`))[0];
  const sas = await order('UA26Y00011');
  const o123 = await order('123PRNBPDCL2025');
  const lg = (await prisma.$queryRaw<{ id: number; po_no: string }[]>(sql`SELECT id, po_no FROM lg_order WHERE po_no LIKE '%117%118%NBPDCL%' ORDER BY id LIMIT 1`))[0];
  const sasLg = sas ? (await prisma.$queryRaw<{ id: number }[]>(sql`SELECT id FROM lg_order WHERE order_id = ${sas.id} ORDER BY id LIMIT 1`))[0] : undefined;
  if (!sas || !o123 || !lg || !sasLg) return [`not found: Sasaram ${!!sas}, 123 ${!!o123}, legacy ${!!lg}, Sasaram legacy ${!!sasLg}`];
  // BOM pieces + the order's other legacy planning lines (Sasaram planning CPL0000104 / 105), never the 117/118 order itself
  const pieces = async (id: number) => prisma.$queryRaw<Piece[]>(sql`
    SELECT mark_no AS mark, coalesce(section_key, section) AS sec, length_mm::float AS len FROM bom_pieces WHERE order_id = ${id}
    UNION ALL
    SELECT pl.mark_no, pl.section_key, pl.length_mm::float FROM lg_planning_line pl JOIN lg_order lo ON lo.id = pl.lg_order_id
    WHERE lo.order_id = ${id} AND pl.lg_order_id <> ${lg.id} AND pl.lg_row_id NOT IN (SELECT lg_row_id FROM lg_planning_line WHERE planning_id IN (SELECT planning_id FROM lg_planning_line WHERE lg_order_id = ${lg.id}))`);
  const [pS, p1] = [await pieces(sas.id), await pieces(o123.id)];
  out.push(`BOM pieces: Sasaram ${pS.length}, 123/PR/NBPDCL/2025 ${p1.length}`);
  const lines = await prisma.$queryRaw<(Piece & { row: bigint; pcs: number | null })[]>(sql`
    SELECT lg_row_id AS row, mark_no AS mark, section_key AS sec, length_mm::float AS len, req_pcs::float AS pcs FROM lg_planning_line WHERE lg_order_id = ${lg.id}`);
  const toS: bigint[] = [], to1: string[] = [], unclear: string[] = [];
  for (const l of lines) {
    const a = fit(l, pS), b = fit(l, p1);
    const tag = `${l.mark ?? '–'} ${l.sec ?? ''} ${l.len ?? ''}mm ${l.pcs ?? ''}pcs`;
    if (a > b) toS.push(l.row); else if (b > a) to1.push(tag); else unclear.push(`${tag} (${a ? 'fits both' : 'fits none'})`);
  }
  out.push(`planning lines ${lines.length}: Sasaram ${toS.length}, 123 ${to1.length}, unclear ${unclear.length}${unclear.length ? ` – ${unclear.join('; ').slice(0, 600)}` : ''}`);
  if (toS.length) {
    const pl = await prisma.$executeRaw(sql`UPDATE lg_planning_line SET lg_order_id = ${sasLg.id}, updated_at = now() WHERE lg_row_id IN (${Prisma.join(toS)})`);
    const mv = await prisma.$executeRaw(sql`UPDATE lg_movement_link SET lg_order_id = ${sasLg.id}, updated_at = now() WHERE planning_lg_row_id IN (${Prisma.join(toS)})`);
    const ds = await prisma.$executeRaw(sql`UPDATE lg_dispatch SET lg_order_id = ${sasLg.id}, order_id = ${sas.id} WHERE planning_lg_row_id IN (${Prisma.join(toS)})`).catch(() => 0);
    await prisma.editLog.create({ data: { tableName: 'lg_planning_line', recordId: lg.id, fieldName: 'lg_order_id (117/118 → Sasaram)', oldValue: `legacy order #${lg.id} "${lg.po_no}"`, newValue: `${pl} planning, ${mv} movement, ${ds} dispatch line(s) → ${sas.po} by line items (Puja 20-12-2026 "117/118 to Sasaram ka hi tha")`, userId: null, userName: byName } });
    out.push(`moved to Sasaram: planning ${pl}, movement ${mv}, dispatch ${ds}`);
  }
  if (!unclear.length && to1.length) {
    await prisma.$executeRaw(sql`UPDATE lg_order SET order_id = ${o123.id}, link_status = 'LINKED_APP_ORDER', updated_at = now() WHERE id = ${lg.id} AND order_id IS NULL`);
    await prisma.editLog.create({ data: { tableName: 'lg_order', recordId: lg.id, fieldName: 'order_id', oldValue: null, newValue: `${o123.id} (${o123.po}) – the lines left after 117/118 went to Sasaram fit its BOM (Puja 20-12-2026)`, userId: null, userName: byName } });
    out.push(`legacy order #${lg.id} (rest) → ${o123.po}`);
  } else out.push(`legacy order #${lg.id} not linked to 123 (${unclear.length} unclear line(s))`);
  if (toS.length) { const { backwardMapping } = await import('./backwardMapping'); out.push(...(await backwardMapping().catch((e: Error) => [`backward mapping: ${e.message}`])).slice(-6)); }
  return out;
}
