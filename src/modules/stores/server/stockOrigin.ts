// Stock origin (rule 299, Puja 21-12-2026) – rules in src/lib/stores/stockOrigin.ts. Table stock_origin
// (migration 20261231110000_stock_origin); AUTO rows rebuilt by the daily job 'stock-origin' and Maintenance
// STOCK_ORIGIN_2112, MANUAL rows (Admin) kept. Read by Factory › Stock ("Bought / cut for" under Order · mark).
import { prisma } from '@/lib/prisma';
import { Prisma } from '@prisma/client';
import { worksOrderNo } from '@/lib/orders/worksOrder';
import { indentOrder, noteRefs, pickBomMark, pickIndent, pickPurchase, type OriginResult, type PurchaseCandidate } from '@/lib/stores/stockOrigin';
import { sectionKeyWithMaster } from '@/lib/bom/parse';
import { loadSectionMasterIndex } from '@/modules/sections/server/keys';

export interface OriginRow extends OriginResult {
  sourceKind: 'STORE' | 'CUT_PIECE';
  sourceId: number;
  section: string;
  lengthMm: number;
  pcs: number;
  active: boolean;
}

const ymd = (d: Date | string) => (typeof d === 'string' ? d.slice(0, 10) : d.toISOString().slice(0, 10));
const norm = (k: string) => String(k ?? '').toUpperCase().replace(/\s+/g, '');

async function tableReady(): Promise<boolean> {
  const r = await prisma.$queryRaw<{ n: number }[]>(Prisma.sql`SELECT count(*)::int AS n FROM information_schema.tables WHERE table_name = 'stock_origin'`).catch(() => [{ n: 0 }]);
  return (r[0]?.n ?? 0) > 0;
}

/** Purchases (RM receipts + Tally purchases linked to an order) per section key. */
async function purchasesBySection(): Promise<Map<string, PurchaseCandidate[]>> {
  const out = new Map<string, PurchaseCandidate[]>();
  const add = (key: string | null, c: PurchaseCandidate) => {
    if (!key) return;
    const k = norm(key);
    out.set(k, [...(out.get(k) ?? []), c]);
  };
  const lots = await prisma.$queryRaw<{ section_key: string; order_id: number; d: Date; receipt_no: string }[]>(Prisma.sql`
    SELECT l.section_key, r.order_id, r.receipt_date AS d, r.receipt_no FROM rm_receipt_lots l JOIN rm_receipts r ON r.id = l.receipt_id
     WHERE l.decision <> 'REJECTED'`).catch(() => []);
  for (const l of lots) add(l.section_key, { orderId: l.order_id, date: ymd(l.d), ref: `RM receipt ${l.receipt_no}` });
  // Tally purchases → orders through the indent (rule 297, Maintenance PURCHASE_ORDER_MAP → purchase_order_map),
  // plus any purchase line linked straight to an order (tl_order_links).
  const pm = await prisma.$queryRaw<{ section_key: string | null; order_id: number; d: Date; voucher_no: string | null; basis: string | null }[]>(Prisma.sql`
    SELECT section_key, order_id, purchase_date AS d, voucher_no, basis FROM purchase_order_map WHERE order_id IS NOT NULL`).catch(() => []);
  for (const p of pm) add(p.section_key, { orderId: p.order_id, date: ymd(p.d), ref: `Tally purchase ${p.voucher_no ?? '–'}${p.basis && /assum/i.test(p.basis) ? ' (indent assumed)' : ''}` });
  const idx = await loadSectionMasterIndex();
  const tp = await prisma.$queryRaw<{ id: bigint; item_name: string | null; voucher_no: string | null; d: Date; order_id: number }[]>(Prisma.sql`
    SELECT p.id, p.item_name, p.voucher_no, p.voucher_date AS d, k.order_id
      FROM tl_purchase p JOIN tl_order_links k ON k.tl_table = 'tl_purchase' AND k.tl_row_id = p.id`).catch(() => []);
  for (const p of tp) add(sectionKeyWithMaster(p.item_name, idx), { orderId: p.order_id, date: ymd(p.d), ref: `Tally purchase ${p.voucher_no ?? p.id}` });
  return out;
}

/** Indents per section: issued app indents, and the old register's indent lines (dated by the PO they belong to). */
async function indentsBySection(): Promise<Map<string, PurchaseCandidate[]>> {
  const out = new Map<string, PurchaseCandidate[]>();
  const rows = await prisma.$queryRaw<{ section_key: string; order_id: number; d: Date; ref: string }[]>(Prisma.sql`
    SELECT l.section_key, i.order_id, COALESCE(i.issued_at, i.created_at)::date AS d, i.indent_no AS ref
      FROM rm_indent_lines l JOIN rm_indents i ON i.id = l.indent_id WHERE i.status = 'ISSUED'
    UNION ALL
    SELECT r.section_key, r.order_id, r.po_date AS d, r.indent_no AS ref
      FROM register_lines r WHERE r.indent_kind = 'INDENT' AND r.order_id IS NOT NULL AND r.section_key IS NOT NULL AND r.po_date IS NOT NULL AND r.indent_no IS NOT NULL AND r.duplicate_of_id IS NULL`);
  for (const r of rows) out.set(norm(r.section_key), [...(out.get(norm(r.section_key)) ?? []), { orderId: r.order_id, date: ymd(r.d), ref: `indent ${r.ref}` }]);
  return out;
}

/** Works out the origin of every stock row (dry: nothing written). */
export async function computeStockOrigins(): Promise<OriginRow[]> {
  const [store, cuts, jobs, purchases, indents, master] = await Promise.all([
    prisma.rmStoreStock.findMany({ select: { id: true, section: true, sectionKey: true, lengthMm: true, qty: true, kind: true, note: true, reservedIndentNo: true, active: true, createdAt: true } }),
    prisma.cutPieceStock.findMany({ select: { id: true, sectionKey: true, sectionLabel: true, lengthMm: true, pcs: true, markNo: true, fromOrderId: true, note: true, active: true, createdAt: true } }),
    prisma.productionJob.findMany({ select: { jobNo: true, orderId: true } }),
    purchasesBySection(),
    indentsBySection(),
    prisma.sectionMaster.findMany({ select: { sectionKey: true } }),
  ]);
  const { canonicalStockKey } = await import('@/lib/stores/cutPieceKey');
  const keys = new Set(master.map((m) => m.sectionKey.toUpperCase()));
  const canon = (k: string) => canonicalStockKey(k, keys);
  const live = new Set((await prisma.order.findMany({ where: { cancelStatus: null }, select: { id: true } })).map((o) => o.id));
  const allOrders = new Set((await prisma.order.findMany({ select: { id: true } })).map((o) => o.id));
  const jobOrder = new Map(jobs.map((j) => [j.jobNo.toUpperCase(), j.orderId]));
  const wo = (id: number) => worksOrderNo(id);
  const bom = await prisma.$queryRaw<{ order_id: number; mark_no: string; section_key: string | null; length_mm: number | null }[]>(Prisma.sql`
    SELECT p.order_id, upper(trim(p.mark_no)) AS mark_no, p.section_key, p.length_mm FROM bom_pieces p
      JOIN (SELECT DISTINCT ON (order_id) id FROM bom_uploads ORDER BY order_id, id DESC) u ON u.id = p.upload_id
     WHERE p.mark_no IS NOT NULL`).catch(() => []);
  const bomBy = new Map<string, { orderId: number }[]>();
  for (const b of bom) {
    if (!live.has(b.order_id) || !b.section_key) continue;
    const k = `${b.mark_no}|${canon(norm(b.section_key))}|${b.length_mm ?? ''}`;
    bomBy.set(k, [...(bomBy.get(k) ?? []), { orderId: b.order_id }]);
  }
  const byPurchase = (sectionKey: string, since: Date): OriginResult | null => {
    const c = purchases.get(canon(norm(sectionKey))) ?? purchases.get(norm(sectionKey)) ?? [];
    const i = indents.get(canon(norm(sectionKey))) ?? indents.get(norm(sectionKey)) ?? [];
    return pickPurchase(c, ymd(since), wo) ?? pickIndent(i.filter((x) => allOrders.has(x.orderId)), ymd(since), wo);
  };
  // No stock without an order (Puja 25-12-2026): the section itself was never bought or indented on record – a later
  // purchase of it, else a two-size key ("100X50X6/50X6") by its first size. Always shown as assumed.
  const nearSize = (sectionKey: string, since: Date): OriginResult | null => {
    const later = [...(purchases.get(canon(norm(sectionKey))) ?? []), ...(indents.get(canon(norm(sectionKey))) ?? []).filter((x) => allOrders.has(x.orderId))].sort((a, b) => a.date.localeCompare(b.date))[0];
    if (later) return { orderId: later.orderId, basis: 'PURCHASE_ASSUMED', how: `Assumed – first purchase / indent of this section on record, dated after it came into stock: ${wo(later.orderId)} (${later.ref}, ${later.date.split('-').reverse().join('-')})` };
    const parts = norm(sectionKey).split('/').filter(Boolean);
    if (parts.length > 1) for (const p of parts) {
      const r = byPurchase(p, since);
      if (r?.orderId) return { ...r, basis: 'PURCHASE_ASSUMED', how: `Assumed by size ${p} of ${sectionKey}: ${r.how}` };
    }
    return null;
  };
  const storeById = new Map(store.map((s) => [s.id, s]));
  const okOrder = (id: number | null | undefined): id is number => !!id && allOrders.has(id);

  const storeOrigin = (s: (typeof store)[number], depth = 0): OriginResult => {
    // "IND-<n>-STOCK" = old stock given to that order, not bought for it (rule 311): the row's own trail comes first.
    const given = /-STOCK$/i.test(String(s.reservedIndentNo ?? '').trim());
    const ind = indentOrder(s.reservedIndentNo);
    if (okOrder(ind) && !given) return { orderId: ind, basis: 'RECORD', how: `Kept for indent ${s.reservedIndentNo} (${wo(ind)})` };
    const n = noteRefs(s.note);
    const j = n.jobNo ? jobOrder.get(n.jobNo.toUpperCase()) : undefined;
    if (okOrder(j)) return { orderId: j, basis: 'RECORD', how: `Remnant of job ${n.jobNo} (${wo(j)})` };
    if (okOrder(n.orderId)) return { orderId: n.orderId, basis: 'RECORD', how: `Offcut of ${wo(n.orderId)} (own note)` };
    if (n.parentRow && depth < 3) {
      const p = storeById.get(n.parentRow);
      if (p) {
        const r = storeOrigin(p, depth + 1);
        if (r.orderId) return { ...r, how: `From stock row #${p.id}: ${r.how}` };
      }
    }
    const p = byPurchase(s.sectionKey, s.createdAt);
    if (p) return p;
    if (okOrder(ind)) return { orderId: ind, basis: 'RECORD', how: `Given to ${wo(ind)} (${s.reservedIndentNo}); no earlier purchase, job or indent on record` };
    return nearSize(s.sectionKey, s.createdAt) ?? { orderId: null, basis: 'NOT_TRACED', how: 'Not traced – no indent, job or purchase of this section on record before it came into stock' };
  };

  const out: OriginRow[] = [];
  for (const s of store) out.push({ sourceKind: 'STORE', sourceId: s.id, section: s.section, lengthMm: s.lengthMm, pcs: s.qty, active: s.active, ...storeOrigin(s) });
  for (const c of cuts) {
    let r: OriginResult | null = null;
    if (okOrder(c.fromOrderId)) r = { orderId: c.fromOrderId, basis: 'RECORD', how: `Cut for ${wo(c.fromOrderId)}${c.markNo ? ` · ${c.markNo}` : ''}` };
    const n = noteRefs(c.note);
    if (!r && okOrder(n.orderId)) r = { orderId: n.orderId, basis: 'RECORD', how: `${wo(n.orderId)} (own note)` };
    if (!r && c.markNo) r = pickBomMark(c.markNo, bomBy.get(`${c.markNo.trim().toUpperCase()}|${canon(norm(c.sectionKey))}|${c.lengthMm}`) ?? [], wo);
    if (!r) r = byPurchase(c.sectionKey, c.createdAt) ?? nearSize(c.sectionKey, c.createdAt);
    out.push({ sourceKind: 'CUT_PIECE', sourceId: c.id, section: c.sectionLabel ?? c.sectionKey, lengthMm: c.lengthMm, pcs: c.pcs, active: c.active, ...(r ?? { orderId: null, basis: 'NOT_TRACED', how: 'Not traced – no order, BOM mark or purchase of this section on record' }) });
  }
  return out;
}

/** Writes the AUTO origins (MANUAL rows kept); returns counts by basis. */
export async function saveStockOrigins(rows: OriginRow[], by: string): Promise<{ saved: number; kept: number }> {
  if (!(await tableReady())) throw new Error('stock_origin table missing – apply migration 20261231110000_stock_origin first');
  const manual = new Set((await prisma.$queryRaw<{ k: string }[]>(Prisma.sql`SELECT source_kind || '|' || source_id AS k FROM stock_origin WHERE basis = 'MANUAL'`)).map((r) => r.k));
  let saved = 0;
  for (const r of rows) {
    if (manual.has(`${r.sourceKind}|${r.sourceId}`)) continue;
    await prisma.$executeRaw(Prisma.sql`
      INSERT INTO stock_origin (source_kind, source_id, order_id, basis, how, set_by_name, set_at)
      VALUES (${r.sourceKind}, ${r.sourceId}, ${r.orderId}, ${r.basis}, ${r.how.slice(0, 500)}, ${by}, now())
      ON CONFLICT (source_kind, source_id) DO UPDATE SET order_id = EXCLUDED.order_id, basis = EXCLUDED.basis, how = EXCLUDED.how, set_by_name = EXCLUDED.set_by_name, set_at = now()
      WHERE stock_origin.basis <> 'MANUAL' AND (stock_origin.order_id IS DISTINCT FROM EXCLUDED.order_id OR stock_origin.how IS DISTINCT FROM EXCLUDED.how)`);
    saved++;
  }
  return { saved, kept: manual.size };
}

/** Origins for the Stock page rows ("STORE|id" / "CUT_PIECE|id" → how). */
export async function stockOriginsFor(storeIds: number[], cutIds: number[]): Promise<Map<string, { orderId: number | null; basis: string; how: string }>> {
  const m = new Map<string, { orderId: number | null; basis: string; how: string }>();
  if ((!storeIds.length && !cutIds.length) || !(await tableReady())) return m;
  const rows = await prisma.$queryRaw<{ source_kind: string; source_id: number; order_id: number | null; basis: string; how: string }[]>(Prisma.sql`
    SELECT source_kind, source_id, order_id, basis, how FROM stock_origin
     WHERE (source_kind = 'STORE' AND source_id = ANY(${storeIds}::int[])) OR (source_kind = 'CUT_PIECE' AND source_id = ANY(${cutIds}::int[]))`);
  for (const r of rows) m.set(`${r.source_kind}|${r.source_id}`, { orderId: r.order_id, basis: r.basis, how: r.how });
  return m;
}

/** Scheduler job 'stock-origin'. */
export async function runStockOriginJob(by: string): Promise<string> {
  const rows = await computeStockOrigins();
  const { saved, kept } = await saveStockOrigins(rows, `${by} – rule 299`);
  const count = (b: string) => rows.filter((r) => r.active && r.basis === b).length;
  return `Stock origin: ${rows.length} rows checked, ${saved} written, ${kept} Admin choices kept. Active rows – own record ${count('RECORD')}, BOM mark ${count('BOM_MARK')}, from purchase ${count('PURCHASE')}, assumed ${count('PURCHASE_ASSUMED')}, not traced ${count('NOT_TRACED')}.`;
}
