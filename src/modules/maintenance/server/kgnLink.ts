import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { poNoKeySql } from '@/lib/orders/poNumber';

// Puja 20-12-2026: "ise KGN ke order se jodo, ab jo balance bachega wo ghar pe bana hoga, isme specially V-cross arm humne
// bahar se liye the". KGN order 123/PR/NBPDCL/2025:
//  1. the outside purchases (S.K. Industries pre-fabricated steel / earthing / danger boards / stay sets, Professional India
//     clamps, UIC coil earthing, M.N. Hardware pipe earthing; May–June 2026) are linked to the order (tl_order_links);
//  2. the legacy KGN order "117, 118/123/PR/NBPDCL/2025" (planning CPL0000081) is linked to the order, and the one planning
//     line moved to Sasaram earlier today (with its movement lines) comes back;
//  3. balance = KGN sales − bought out = made at Ceebuild (reported).

const sql = Prisma.sql;
const BY = 'Puja Agarwal 20-12-2026 – KGN bought out (entered by system)';

export async function kgnLink(): Promise<string[]> {
  const out: string[] = [];
  const o = (await prisma.$queryRaw<{ id: number; po: string }[]>(sql`SELECT id, po_number AS po FROM orders WHERE ${Prisma.raw(poNoKeySql('po_number'))} = '123PRNBPDCL2025' ORDER BY id LIMIT 1`))[0];
  if (!o) return ['order 123/PR/NBPDCL/2025 not found'];
  // 1. purchases
  const p = await prisma.$queryRaw<{ id: bigint; dt: Date; party: string; item: string; qty: number | null; uom: string | null; amt: number | null }[]>(sql`
    SELECT id, voucher_date AS dt, party_name AS party, item_name AS item, qty::float AS qty, uom, amount::float AS amt FROM tl_purchase
    WHERE voucher_date BETWEEN '2026-05-20' AND '2026-06-30' AND (
      (party_name ~* 'S\\.?\\s*K\\.?\\s*INDUSTR' AND item_name ~* 'FABRICAT|EARTH|DANGER|STAY')
      OR (party_name ~* 'PROFESSIONAL INDIA' AND item_name ~* 'CLAMP')
      OR (party_name ~* 'UIC UDYOG' AND item_name ~* 'COIL EARTH')
      OR (party_name ~* 'M\\.?\\s*N\\.?\\s*HARDWARE' AND item_name ~* 'PIPE EARTH'))`);
  let n = 0;
  for (const r of p) {
    const other = await prisma.$queryRaw<{ order_id: number }[]>(sql`SELECT order_id FROM tl_order_links WHERE tl_table = 'tl_purchase' AND tl_row_id = ${r.id} AND order_id <> ${o.id}`);
    if (other.length) { out.push(`${r.party} ${r.item}: already on order #${other.map((x) => x.order_id).join(',')} – not changed`); continue; }
    n += await prisma.$executeRaw(sql`INSERT INTO tl_order_links (tl_table, tl_row_id, order_id, share, linked_by_name) VALUES ('tl_purchase', ${r.id}, ${o.id}, 1, ${BY}) ON CONFLICT (tl_table, tl_row_id, order_id) DO NOTHING`);
  }
  if (n) await prisma.editLog.create({ data: { tableName: 'tl_order_links', recordId: o.id, fieldName: 'bought-out purchases → order', oldValue: null, newValue: `${n} Tally purchase line(s) → ${o.po}: ${p.map((r) => `${r.party} ${r.item} ${r.qty ?? ''} ${r.uom ?? ''}`).join('; ')}`.slice(0, 4000), userId: null, userName: BY } });
  out.push(`bought out linked to ${o.po}: ${n} new (${p.length} lines) – ${p.map((r) => `${r.dt.toISOString().slice(0, 10)} ${r.party.slice(0, 18)} ${r.item.slice(0, 30)} ${r.qty ?? ''} ${r.uom ?? ''} Rs ${Math.round(r.amt ?? 0)}`).join('; ')}`.slice(0, 1200));
  // 2. legacy order + the line moved to Sasaram
  const lg = (await prisma.$queryRaw<{ id: number; order_id: number | null }[]>(sql`SELECT id, order_id FROM lg_order WHERE po_no LIKE '%117%118%NBPDCL%' ORDER BY id LIMIT 1`))[0];
  if (lg) {
    if (!lg.order_id) {
      await prisma.$executeRaw(sql`UPDATE lg_order SET order_id = ${o.id}, link_status = 'LINKED_APP_ORDER', updated_at = now() WHERE id = ${lg.id}`);
      await prisma.editLog.create({ data: { tableName: 'lg_order', recordId: lg.id, fieldName: 'order_id', oldValue: null, newValue: `${o.id} (${o.po}) – all KGN sales are on this PO in Tally (Puja 20-12-2026)`, userId: null, userName: BY } });
    }
    const moved = await prisma.$queryRaw<{ row: bigint }[]>(sql`
      SELECT pl.lg_row_id AS row FROM lg_planning_line pl JOIN lg_planning p ON p.id = pl.planning_id
      WHERE p.planning_no LIKE '%0000081' AND pl.lg_order_id <> ${lg.id}`);
    if (moved.length) {
      const ids = moved.map((m) => m.row);
      const a = await prisma.$executeRaw(sql`UPDATE lg_planning_line SET lg_order_id = ${lg.id}, updated_at = now() WHERE lg_row_id IN (${Prisma.join(ids)})`);
      const b = await prisma.$executeRaw(sql`UPDATE lg_movement_link SET lg_order_id = ${lg.id}, updated_at = now() WHERE planning_lg_row_id IN (${Prisma.join(ids)})`);
      await prisma.editLog.create({ data: { tableName: 'lg_planning_line', recordId: lg.id, fieldName: 'lg_order_id (back to KGN)', oldValue: 'Sasaram (matched by BOM earlier today)', newValue: `${a} planning, ${b} movement line(s) back to the KGN legacy order (Puja 20-12-2026)`, userId: null, userName: BY } });
      out.push(`back from Sasaram to KGN: planning ${a}, movement ${b}`);
    }
    out.push(`legacy KGN order #${lg.id} → ${o.po}`);
  }
  // 3. balance = sales − bought out (by item kind)
  const sales = await prisma.$queryRaw<{ item: string; uom: string | null; qty: number }[]>(sql`
    SELECT item_name AS item, max(uom) AS uom, sum(qty)::float AS qty FROM tl_sales WHERE ${Prisma.raw(poNoKeySql('order_ref'))} = '123PRNBPDCL2025' GROUP BY 1`);
  out.push(`KGN sales: ${sales.map((s) => `${s.item} ${s.qty} ${s.uom ?? ''}`).join('; ')}`);
  const kg = (re: RegExp) => p.filter((r) => re.test(r.item) && /KG|MT|TON|MTR/i.test(r.uom ?? '')).reduce((t, r) => t + ((r.uom ?? '').match(/KG/i) ? (r.qty ?? 0) : (r.qty ?? 0) * 1000), 0);
  const fabKg = sales.filter((s) => /FABRICAT/i.test(s.item) && /KG/i.test(s.uom ?? '')).reduce((t, s) => t + s.qty, 0);
  const boughtKg = kg(/FABRICAT|CLAMP/i);
  out.push(`structure: sold ${Math.round(fabKg)} kg, bought out ${Math.round(boughtKg)} kg (pre-fabricated steel taken as MT, clamps kg) → made at Ceebuild ≈ ${Math.round(fabKg - boughtKg)} kg`);
  return out;
}

/** Puja 20-12-2026 "recheck kro" – what Ceebuild made for KGN from its own records (planning, movement, dispatch) vs Tally. */
export async function kgnRecheck(): Promise<string[]> {
  const out: string[] = [];
  const pl = await prisma.$queryRaw<{ mark: string | null; sec: string | null; len: number | null; pcs: number | null; kg: number | null }[]>(sql`
    SELECT pl.mark_no AS mark, pl.section_key AS sec, pl.length_mm::float AS len, pl.req_pcs::float AS pcs, pl.req_kg_std::float AS kg
    FROM lg_planning_line pl JOIN lg_planning p ON p.id = pl.planning_id WHERE p.planning_no LIKE '%0000081' ORDER BY 1`);
  const tot = pl.reduce((t, r) => t + (r.kg ?? 0), 0);
  out.push(`planning CPL0000081: ${pl.length} lines, ${Math.round(tot)} kg (std) – ${pl.map((r) => `${r.mark ?? '–'} ${r.sec} ${r.len}mm ×${r.pcs} = ${Math.round(r.kg ?? 0)}kg`).join('; ')}`.slice(0, 1400));
  const mv = await prisma.$queryRaw<{ t: string | null; dir: string | null; n: number; kg: number | null; d1: Date | null; d2: Date | null; party: string | null }[]>(sql`
    SELECT move_type AS t, direction AS dir, count(*)::int AS n, sum(coalesce(kg_legacy, kg_std))::float AS kg, min(move_date) AS d1, max(move_date) AS d2, left(string_agg(DISTINCT party_raw, ', '), 60) AS party
    FROM lg_movement_link WHERE split_part(planning_key, '@', 1) LIKE '%0000081' GROUP BY 1, 2 ORDER BY 1, 2`);
  out.push(`movement: ${mv.map((m) => `${m.t ?? ''} ${m.dir} ${m.n} lines ${Math.round(m.kg ?? 0)} kg ${m.d1?.toISOString().slice(0, 10)}..${m.d2?.toISOString().slice(0, 10)} (${m.party ?? ''})`).join('; ')}`);
  const dsp = await prisma.$queryRaw<{ n: number; kg: number | null; d1: Date | null; d2: Date | null }[]>(sql`
    SELECT count(*)::int AS n, sum(coalesce(kg_legacy, kg_std))::float AS kg, min(dispatch_date) AS d1, max(dispatch_date) AS d2 FROM lg_dispatch WHERE split_part(planning_key, '@', 1) LIKE '%0000081'`);
  out.push(`legacy dispatch: ${dsp[0]?.n ?? 0} lines ${Math.round(dsp[0]?.kg ?? 0)} kg ${dsp[0]?.d1?.toISOString().slice(0, 10) ?? ''}..${dsp[0]?.d2?.toISOString().slice(0, 10) ?? ''}`);
  const inv = await prisma.$queryRaw<{ v: string | null; d: Date; item: string; qty: number | null; uom: string | null; val: number | null }[]>(sql`
    SELECT voucher_no AS v, voucher_date AS d, item_name AS item, sum(qty)::float AS qty, max(uom) AS uom, sum(taxable_value)::float AS val
    FROM tl_sales WHERE ${Prisma.raw(poNoKeySql('order_ref'))} = '123PRNBPDCL2025' GROUP BY 1, 2, 3 ORDER BY 2`);
  out.push(`Tally invoices: ${inv.map((i) => `${i.d.toISOString().slice(0, 10)} ${i.v} ${i.item.replace('GALVANIZED FABRICATED STRUCTURAL MATERIALS', 'GFS')} ${i.qty} ${i.uom ?? ''} Rs ${Math.round(i.val ?? 0)}`).join('; ')}`);
  return out;
}

/** Puja 20-12-2026 "yes": (1) where the 4,760 kg of KGN bill CB/40 (31-05) came from; (2) where the rest of the galvanised CPL0000081 material went. */
export async function kgnTrace(): Promise<string[]> {
  const out: string[] = [];
  const p = await prisma.$queryRaw<{ dt: Date; party: string; inv: string | null; item: string; qty: number | null; uom: string | null; amt: number | null; ref: string | null }[]>(sql`
    SELECT voucher_date AS dt, party_name AS party, coalesce(supplier_invoice_no, voucher_no) AS inv, item_name AS item, sum(qty)::float AS qty, max(uom) AS uom, sum(amount)::float AS amt, max(order_ref) AS ref
    FROM tl_purchase WHERE voucher_date BETWEEN '2026-04-01' AND '2026-06-05'
      AND item_name !~* '^(MS|M\\.S\\.) (CHANNEL|ANGLE|FLAT|ROUND|PLATE|PIPE)|OXYGEN|ARGON|CO2|GAS|TONER|REGULATOR'
      AND (item_name ~* 'FABRICAT|STRUCTUR|GALVANI|GI |CROSS|CLAMP|STAY|BRACKET|CHANNEL|ANGLE' OR (uom ~* 'KG|MT' AND qty BETWEEN 4000 AND 5500))
    GROUP BY 1, 2, 3, 4 ORDER BY 1`);
  out.push(`PURCHASES Apr–5 Jun (not raw steel/gas): ${p.map((r) => `${r.dt.toISOString().slice(5, 10)} ${r.party.slice(0, 22)} | ${r.item.slice(0, 40)} ${r.qty} ${r.uom ?? ''} Rs ${Math.round(r.amt ?? 0)}${r.ref ? ` [${r.ref}]` : ''}`).join('; ')}`.slice(0, 1800));
  const sj = await prisma.$queryRaw<Record<string, unknown>[]>(sql`SELECT * FROM tl_stock_journal WHERE voucher_date BETWEEN '2026-05-20' AND '2026-06-05' LIMIT 15`).catch(() => []);
  out.push(`stock journals 20-05..05-06: ${sj.length} – ${sj.map((r) => `${String(r.voucher_date).slice(0, 10)} ${r.item_name ?? ''} ${r.qty ?? ''} ${r.narration ?? ''}`).join('; ').slice(0, 500)}`);
  const dn = await prisma.$queryRaw<Record<string, unknown>[]>(sql`SELECT * FROM tl_delivery_note WHERE party_name ~* 'K\\.?\\s*G\\.?\\s*N' LIMIT 15`).catch(() => []);
  out.push(`delivery notes to KGN: ${dn.length} – ${dn.map((r) => `${String(r.voucher_date).slice(0, 10)} ${r.voucher_no ?? ''} ${r.item_name ?? ''} ${r.qty ?? ''}`).join('; ').slice(0, 500)}`);
  // (2) every OUT movement / dispatch of the CPL0000081 marks, any planning, after galvanising
  const marks = await prisma.$queryRaw<{ m: string }[]>(sql`SELECT DISTINCT pl.mark_no AS m FROM lg_planning_line pl JOIN lg_planning p ON p.id = pl.planning_id WHERE p.planning_no LIKE '%0000081' AND pl.mark_no IS NOT NULL`);
  const ms = marks.map((x) => x.m);
  if (ms.length) {
    const sales = await prisma.$queryRaw<{ k: string; party: string | null; n: number; kg: number | null; d1: Date | null; d2: Date | null }[]>(sql`
      SELECT split_part(m.planning_key, '@', 1) AS k, m.party_raw AS party, count(*)::int AS n, sum(coalesce(m.kg_legacy, m.kg_std))::float AS kg, min(m.move_date) AS d1, max(m.move_date) AS d2
      FROM lg_movement_link m JOIN lg_planning_line pl ON pl.lg_row_id = m.planning_lg_row_id
      WHERE pl.mark_no IN (${Prisma.join(ms)}) AND m.move_type ~* 'SALE|DISPATCH' AND m.move_date >= '2026-06-01' GROUP BY 1, 2 ORDER BY 5`);
    out.push(`SALE OUT of the same marks after 1-06 (any planning): ${sales.map((s) => `${s.k} → ${s.party ?? ''} ${s.n} lines ${Math.round(s.kg ?? 0)} kg ${s.d1?.toISOString().slice(0, 10)}..${s.d2?.toISOString().slice(0, 10)}`).join('; ') || 'none'}`);
  }
  const bal = await prisma.$queryRaw<{ mark: string | null; galv_in: number | null; sold: number | null }[]>(sql`
    SELECT pl.mark_no AS mark,
      sum(CASE WHEN m.move_type ~* 'GAL IN' THEN coalesce(m.kg_legacy, m.kg_std) END)::float AS galv_in,
      sum(CASE WHEN m.move_type ~* 'SALE' THEN coalesce(m.kg_legacy, m.kg_std) END)::float AS sold
    FROM lg_movement_link m JOIN lg_planning_line pl ON pl.lg_row_id = m.planning_lg_row_id JOIN lg_planning p ON p.id = pl.planning_id
    WHERE p.planning_no LIKE '%0000081' GROUP BY 1 ORDER BY 1`);
  out.push(`CPL0000081 per mark (galv in / sold kg): ${bal.map((b) => `${b.mark} ${Math.round(b.galv_in ?? 0)}/${Math.round(b.sold ?? 0)}`).join('; ')}`);
  const stock = await prisma.$queryRaw<{ n: number; kg: number | null }[]>(sql`
    SELECT count(*)::int AS n, sum(c.pcs)::float AS kg FROM cut_piece_stock c WHERE c.active AND c.mark_no IN (${Prisma.join(ms.length ? ms : ['-'])})`).catch(() => [{ n: -1, kg: null }]);
  out.push(`cut-piece / store rows with these marks: ${stock[0]?.n} rows, ${Math.round(stock[0]?.kg ?? 0)} pcs`);
  return out;
}

/** Puja 21-12-2026 "item confirm kro" – every line of KGN bills CB/39 and CB/40 (sales, delivery note, e-way) + legacy dispatch / gate rows of those days. */
export async function kgnBillItems(): Promise<string[]> {
  const out: string[] = [];
  const s = await prisma.$queryRaw<Record<string, unknown>[]>(sql`
    SELECT voucher_no, voucher_date::text AS dt, line_no, item_name, qty::float, uom, rate::float, taxable_value::float AS val, dispatch_ref, narration
    FROM tl_sales WHERE party_name ~* 'K\\.?\\s*G\\.?\\s*N' ORDER BY voucher_date, voucher_no, line_no`);
  out.push(...s.map((r) => `SALE ${r.voucher_no} ${r.dt} #${r.line_no}: ${r.item_name} ${r.qty} ${r.uom ?? ''} @${r.rate} = ${Math.round(Number(r.val ?? 0))}${r.dispatch_ref ? ` disp ${r.dispatch_ref}` : ''}${r.narration ? ` | ${String(r.narration).slice(0, 160)}` : ''}`));
  const dn = await prisma.$queryRaw<Record<string, unknown>[]>(sql`SELECT * FROM tl_delivery_note WHERE party_name ~* 'K\\.?\\s*G\\.?\\s*N' AND voucher_date BETWEEN '2026-05-25' AND '2026-06-05'`).catch(() => []);
  out.push(...dn.map((r) => `DN ${r.voucher_no} ${String(r.voucher_date).slice(4, 15)}: ${r.item_name} ${r.qty} ${r.uom ?? ''}${r.narration ? ` | ${String(r.narration).slice(0, 160)}` : ''}${r.godown ? ` godown ${r.godown}` : ''}`));
  const ew = await prisma.$queryRaw<Record<string, unknown>[]>(sql`SELECT * FROM tl_eway WHERE party_name ~* 'K\\.?\\s*G\\.?\\s*N'`).catch(() => []);
  out.push(...ew.map((r) => `EWAY ${r.voucher_no} ${String(r.voucher_date).slice(4, 15)}: ${r.eway_bill_no ?? '–'} vehicle ${r.vehicle_no ?? '–'} ${r.distance_km ?? ''} km`));
  const gate = await prisma.$queryRaw<{ t: string; v: string }[]>(sql`
    SELECT source_tab AS t, vals::text AS v FROM lg_row WHERE vals::text ~* 'K\\.?\\s*G\\.?\\s*N' AND vals::text ~ '2026-05-(29|30|31)|2026-06-0[1-3]|(29|30|31)-0?5-2026|(29|30|31)/0?5/2026|(29|30|31)-May-2026' LIMIT 12`);
  out.push(...gate.map((g) => `LEGACY ${g.t}: ${g.v.replace(/\s+/g, ' ').slice(0, 300)}`));
  return out;
}

/** Puja 21-12-2026: what of planning CPL0000081 was made (galvanised) but never went to KGN, and whether Lanarsy orders can use it. Report only. */
export async function kgnLeftoverLanarsy(): Promise<string[]> {
  const out: string[] = [];
  const rows = await prisma.$queryRaw<{ mark: string | null; sec: string | null; len: number | null; pcs: number | null; kg: number | null; galv: number | null; sold: number | null }[]>(sql`
    WITH m AS (
      SELECT coalesce(pl.mark_no, r.vals->>5) AS mark, m.move_type AS t, coalesce(m.kg_legacy, m.kg_std) AS kg, m.pcs
      FROM lg_movement_link m LEFT JOIN lg_planning_line pl ON pl.lg_row_id = m.planning_lg_row_id LEFT JOIN lg_row r ON r.id = m.lg_row_id
      WHERE split_part(m.planning_key, '@', 1) LIKE '%0000081')
    SELECT p.mark, p.sec, p.len, p.pcs, p.kg,
      (SELECT sum(m.pcs) FROM m WHERE m.mark = p.mark AND m.t ~* 'GAL IN')::float AS galv,
      (SELECT sum(m.pcs) FROM m WHERE m.mark = p.mark AND m.t ~* 'SALE')::float AS sold
    FROM (SELECT pl.mark_no AS mark, max(pl.section_key) AS sec, max(pl.length_mm)::float AS len, sum(pl.req_pcs)::float AS pcs, sum(pl.req_kg_std)::float AS kg
          FROM lg_planning_line pl JOIN lg_planning lp ON lp.id = pl.planning_id WHERE lp.planning_no LIKE '%0000081' GROUP BY 1) p ORDER BY 1`);
  const left = rows.filter((r) => (r.galv ?? 0) - (r.sold ?? 0) > 0 || (!r.sold && (r.pcs ?? 0) > 0));
  out.push(`CPL0000081 made but not gone (pcs galvanised − sold; planned pcs): ${left.map((r) => `${r.mark} ${r.sec} ${r.len}mm galv ${r.galv ?? 0} sold ${r.sold ?? 0} (planned ${r.pcs}, ${Math.round(r.kg ?? 0)} kg)`).join('; ')}`);
  const lan = await prisma.$queryRaw<{ id: number; po: string; status: string | null }[]>(sql`SELECT o.id, o.po_number AS po, NULL::text AS status FROM orders o WHERE o.client ILIKE '%lanarsy%' ORDER BY o.id`);
  out.push(`Lanarsy orders: ${lan.map((o) => `#${o.id} ${o.po} (${o.status ?? ''})`).join('; ')}`);
  if (!lan.length) return out;
  for (const r of left) {
    if (!r.sec || !r.len) continue;
    const hits = await prisma.$queryRaw<{ po: string; mark: string | null; len: number | null; qty: number | null }[]>(sql`
      SELECT o.po_number AS po, b.mark_no AS mark, b.length_mm::float AS len, b.total_qty::float AS qty FROM bom_pieces b JOIN orders o ON o.id = b.order_id
      WHERE b.order_id IN (${Prisma.join(lan.map((o) => o.id))}) AND regexp_replace(upper(coalesce(b.section_key, b.section, '')), '[^A-Z0-9]', '', 'g') = regexp_replace(upper(${r.sec}), '[^A-Z0-9]', '', 'g')
        AND abs(b.length_mm::float - ${Number(r.len)}::float) <= 2`);
    out.push(`${r.mark} ${r.sec} ${r.len}mm → Lanarsy: ${hits.length ? hits.map((h) => `${h.po} mark ${h.mark} ${h.len}mm qty ${h.qty}`).join('; ') : 'no same section + length'}`);
  }
  return out;
}

/**
 * Puja 21-12-2026 "krdo": the CPL0000081 (KGN) pieces made + galvanised but not dispatched (the 31-05 bill CB/40 went
 * from old stock) are put in store stock as galvanised ready pieces (old mark kept, physical count pending, location
 * "verify at count"), and every live order's BOM is searched for the same section + length (±2 mm). Nothing allocated.
 */
export async function kgnLeftoverToStock(): Promise<string[]> {
  const out: string[] = [];
  const TAG = 'KGN-CPL0000081';
  const o = (await prisma.$queryRaw<{ id: number }[]>(sql`SELECT id FROM orders WHERE ${Prisma.raw(poNoKeySql('po_number'))} = '123PRNBPDCL2025' LIMIT 1`))[0];
  const rows = await prisma.$queryRaw<{ mark: string; sec: string; len: number; galv: number; sold: number }[]>(sql`
    WITH m AS (
      SELECT coalesce(pl.mark_no, r.vals->>5) AS mark, m.move_type AS t, m.pcs
      FROM lg_movement_link m LEFT JOIN lg_planning_line pl ON pl.lg_row_id = m.planning_lg_row_id LEFT JOIN lg_row r ON r.id = m.lg_row_id
      WHERE split_part(m.planning_key, '@', 1) LIKE '%0000081')
    SELECT p.mark, p.sec, p.len,
      coalesce((SELECT sum(m.pcs) FROM m WHERE m.mark = p.mark AND m.t ~* 'GAL IN'), 0)::float AS galv,
      coalesce((SELECT sum(m.pcs) FROM m WHERE m.mark = p.mark AND m.t ~* 'SALE'), 0)::float AS sold
    FROM (SELECT pl.mark_no AS mark, max(pl.section_key) AS sec, max(pl.length_mm)::float AS len
          FROM lg_planning_line pl JOIN lg_planning lp ON lp.id = pl.planning_id WHERE lp.planning_no LIKE '%0000081' AND pl.mark_no IS NOT NULL GROUP BY 1) p`);
  const left = rows.filter((r) => r.galv - r.sold > 0 && r.sec && r.len);
  let added = 0;
  for (const r of left) {
    const pcs = Math.round(r.galv - r.sold);
    const lenMm = Math.round(r.len);
    const dup = await prisma.$queryRaw<{ id: number }[]>(sql`SELECT id FROM cut_piece_stock WHERE note LIKE ${'%' + TAG + '%'} AND mark_no = ${r.mark} LIMIT 1`);
    if (dup.length) continue;
    const sm = (await prisma.$queryRaw<{ label: string | null; grade: string | null }[]>(sql`SELECT label, grade FROM section_master WHERE section_key = ${r.sec} LIMIT 1`).catch(() => []))[0];
    const note = `[GALVANISED] READY – UNASSIGNED | old mark ${r.mark} | ${TAG}: made + galvanised for KGN 123/PR/NBPDCL/2025, not dispatched (bill CB/40 went from old stock) – Puja 21-12-2026 | length ${r.len} mm | physical count pending`;
    const c = await prisma.cutPieceStock.create({ data: { sectionKey: r.sec, sectionLabel: sm?.label ?? r.sec, grade: sm?.grade ?? null, lengthMm: lenMm, pcs, markNo: r.mark, fromOrderId: o?.id ?? null, physicalVerificationPending: true, location: 'verify at count', note, createdByName: 'Puja Agarwal 21-12-2026 (entered by system)' } });
    await prisma.editLog.create({ data: { tableName: 'cut_piece_stock', recordId: c.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ mark: r.mark, section: r.sec, lengthMm: lenMm, pcs, note }), userId: null, userName: 'Puja Agarwal 21-12-2026 (entered by system)' } });
    added++;
    out.push(`stock row #${c.id}: ${r.mark} ${r.sec} × ${lenMm} mm – ${pcs} pcs`);
  }
  out.unshift(`galvanised CPL0000081 pieces put in store: ${added} line(s)`);
  for (const r of left) {
    const hits = await prisma.$queryRaw<{ po: string; mark: string | null; len: number | null; qty: number | null }[]>(sql`
      SELECT o.po_number AS po, b.mark_no AS mark, b.length_mm::float AS len, b.total_qty::float AS qty FROM bom_pieces b JOIN orders o ON o.id = b.order_id
      WHERE o.cancel_status IS NULL AND o.id <> ${o?.id ?? 0}
        AND regexp_replace(upper(coalesce(b.section_key, b.section, '')), '[^A-Z0-9]', '', 'g') = regexp_replace(upper(${r.sec}), '[^A-Z0-9]', '', 'g')
        AND abs(b.length_mm::float - ${Number(r.len)}::float) <= 2 LIMIT 8`);
    out.push(`${r.mark} ${r.sec} ${r.len}mm → live orders: ${hits.length ? hits.map((h) => `${h.po} ${h.mark} ${h.len}mm qty ${h.qty}`).join('; ') : 'none'}`);
  }
  return out;
}
