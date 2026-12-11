import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { callN8n } from '@/lib/n8n';
import { itemBomSaleItems, SALE_ITEM_RAW_KEY, saleItemBadge, saleItemMail, saleItemOfRaw, saleItemUnitKg, type SaleBomMark, type SaleCategory, type SaleItemRules, type SaleLibraryRow, type SaleLine, type SaleUnit } from '@/lib/bom/saleItems';

// Sale items clubbed in a structure BOM (Puja 09-12-2026): the masters for the matcher and the one
// mail per BOM to the BOM-check approver (plan_settings.bom_check_approver_email – Puja), never the
// client, never the factory. The pure rules are in src/lib/bom/saleItems.ts.

type Db = Prisma.TransactionClient | typeof prisma;

const tableExists = async (db: Db, table: string) =>
  ((await db.$queryRawUnsafe<{ n: number }[]>(`SELECT 1 AS n FROM information_schema.tables WHERE table_name = $1 LIMIT 1`, table).catch(() => [])) as unknown[]).length > 0;
const columnExists = async (db: Db, table: string, column: string) =>
  ((await db.$queryRawUnsafe<{ n: number }[]>(`SELECT 1 AS n FROM information_schema.columns WHERE table_name = $1 AND column_name = $2 LIMIT 1`, table, column).catch(() => [])) as unknown[]).length > 0;
const asUnit = (u: unknown): SaleUnit => (String(u ?? '').toUpperCase() === 'SET' ? 'SET' : 'NOS');

/**
 * Sale-item marks of an order's latest BOM (the 'Sale item' tag on bom_pieces.raw – the one shared filter for
 * inspection, packing and dispatch screens): upper-case mark -> BOM qty, section, length, unit kg and tag text.
 */
export async function saleBomMarksOfOrder(orderId: number, db: Db = prisma): Promise<Map<string, SaleBomMark>> {
  const up = await db.bomUpload.findFirst({ where: { orderId }, orderBy: { id: 'desc' }, select: { id: true } });
  if (!up) return new Map();
  const pieces = await db.bomPiece.findMany({ where: { uploadId: up.id, scopeRemoved: false, clientSupply: false }, orderBy: { rowNo: 'asc' }, select: { markNo: true, section: true, lengthMm: true, totalQty: true, unitWtKg: true, raw: true } });
  const out = new Map<string, SaleBomMark>();
  for (const p of pieces) {
    const tag = saleItemOfRaw(p.raw);
    const k = String(p.markNo ?? '').trim().toUpperCase();
    if (!tag || !k) continue;
    const qty = p.totalQty ? p.totalQty.toNumber() : 0;
    const cur = out.get(k);
    if (cur) cur.qty += qty;
    else out.set(k, { markNo: k, qty, tag, section: p.section, lengthMm: p.lengthMm, unitWtKg: p.unitWtKg ? p.unitWtKg.toNumber() : saleItemUnitKg(p.raw, qty) });
  }
  return out;
}

/** Sale-item marks of several orders' latest BOMs in one query: order id -> (upper-case mark -> tag text). */
export async function saleMarksOfOrders(orderIds: number[], db: Db = prisma): Promise<Map<number, Map<string, string>>> {
  const out = new Map<number, Map<string, string>>();
  const ids = [...new Set(orderIds)].filter((x) => Number.isInteger(x) && x > 0);
  if (!ids.length) return out;
  const rows = await db
    .$queryRaw<{ order_id: number; mark: string; tag: string }[]>(Prisma.sql`
      SELECT u.order_id, upper(btrim(p.mark_no)) AS mark, p.raw->>${SALE_ITEM_RAW_KEY} AS tag
      FROM bom_pieces p JOIN bom_uploads u ON u.id = p.upload_id
      WHERE u.id IN (SELECT max(id) FROM bom_uploads WHERE order_id IN (${Prisma.join(ids)}) GROUP BY order_id)
        AND btrim(coalesce(p.mark_no, '')) <> '' AND btrim(coalesce(p.raw->>${SALE_ITEM_RAW_KEY}, '')) <> '' AND NOT p.scope_removed AND NOT p.client_supply`)
    .catch(() => []);
  for (const r of rows) {
    const m = out.get(Number(r.order_id)) ?? new Map<string, string>();
    if (!m.has(r.mark)) m.set(r.mark, r.tag);
    out.set(Number(r.order_id), m);
  }
  return out;
}

/** Sale-item marks of an order's latest BOM: upper-case mark -> tag text. */
export async function saleMarksOfOrder(orderId: number, db: Db = prisma): Promise<Map<string, string>> {
  return new Map([...(await saleBomMarksOfOrder(orderId, db))].map(([k, v]) => [k, v.tag]));
}

/** Categories (sale_item_categories, active), library rows with sale_unit, and the length setting. Missing tables = that part off. */
export async function loadSaleItemRules(db: Db = prisma): Promise<SaleItemRules> {
  const [hasCat, hasUnit, hasLen] = await Promise.all([tableExists(db, 'sale_item_categories'), columnExists(db, 'approved_drawings', 'sale_unit'), columnExists(db, 'plan_settings', 'sale_item_max_len_mm')]);
  const [cats, lib, len] = await Promise.all([
    hasCat ? db.$queryRawUnsafe<{ code: string; label: string; match_terms: string[] | null; unit: string }[]>(`SELECT code, label, match_terms, unit FROM sale_item_categories WHERE active ORDER BY id`).catch(() => []) : Promise.resolve([]),
    hasUnit ? db.$queryRawUnsafe<{ drawing_no: string; item_type: string; sale_unit: string }[]>(`SELECT drawing_no, item_type, sale_unit FROM approved_drawings WHERE sale_unit IS NOT NULL AND status <> 'SUPERSEDED'`).catch(() => []) : Promise.resolve([]),
    hasLen ? db.$queryRawUnsafe<{ v: number | null }[]>(`SELECT sale_item_max_len_mm AS v FROM plan_settings WHERE id = 1`).catch(() => []) : Promise.resolve([]),
  ]);
  const categories: SaleCategory[] = cats.map((c) => ({ code: c.code, label: c.label, terms: (c.match_terms ?? []).filter((t) => t && t.trim()), unit: asUnit(c.unit) })).filter((c) => c.terms.length);
  const library: SaleLibraryRow[] = lib.map((r) => ({ drawingNo: r.drawing_no, itemType: r.item_type, unit: asUnit(r.sale_unit) }));
  const v = len[0]?.v;
  return { categories, library, maxLenMm: v === null || v === undefined ? null : Number(v) };
}

/**
 * One mail per BOM: `refKey` = ORDER_BOM:<upload id> or DOCKET:<docket id>. The row in sale_item_notices is
 * claimed before sending (unique ref_key), so a re-run never mails again; only SKIPPED / FAILED may retry.
 * Never from tests, or when n8n mail is off (mailGuard of the BOM check) – then nothing is claimed.
 * Fire-and-forget: never throws.
 */
export async function notifySaleItems(ctx: { refKey: string; refLabel: string; orderId?: number | null; docketId?: number | null; by: string }, lines: SaleLine[]): Promise<string> {
  if (!lines.length) return 'NONE';
  try {
    const { mailGuard } = await import('@/modules/bomCheck/server/mail');
    const guard = mailGuard();
    if (guard) return `SKIPPED: ${guard}`;
    if (!(await tableExists(prisma, 'sale_item_notices'))) return 'SKIPPED: migration 20261214180000_sale_item_categories not applied';
    const ps = await prisma.planSettings.findUnique({ where: { id: 1 }, select: { bomCheckApproverEmail: true } });
    const to = (ps?.bomCheckApproverEmail ?? '').split(/[;,\s]+/).filter((x) => /@/.test(x));
    if (!to.length) return 'SKIPPED: no approver mail in plan settings';
    const claim = await prisma.$queryRawUnsafe<{ id: number }[]>(
      `INSERT INTO sale_item_notices (ref_key, order_id, docket_id, ref_label, lines, status) VALUES ($1, $2, $3, $4, $5::jsonb, 'SENDING')
       ON CONFLICT (ref_key) DO UPDATE SET status = 'SENDING', lines = EXCLUDED.lines, note = NULL WHERE sale_item_notices.status IN ('SKIPPED', 'FAILED')
       RETURNING id`,
      ctx.refKey,
      ctx.orderId ?? null,
      ctx.docketId ?? null,
      ctx.refLabel.slice(0, 300),
      JSON.stringify(lines),
    );
    if (!claim.length) return 'ALREADY_SENT';
    const id = Number(claim[0].id);
    const { MAIL_FROM } = await import('@/modules/inspection/server/calls');
    const { subject, body } = saleItemMail(ctx.refLabel, lines);
    let status = 'SENT';
    let note: string | null = null;
    try {
      const res = await callN8n<{ ok?: boolean; messageId?: string; error?: string }>(
        'ceebuild-send-mail',
        { from: MAIL_FROM, to, cc: [], subject, body, attachments: [], ref: { kind: 'SALE_ITEM_NOTICE', refKey: ctx.refKey, orderId: ctx.orderId ?? null, docketId: ctx.docketId ?? null } },
        AbortSignal.timeout(60_000),
      );
      if (!res || res.ok === false) { status = 'FAILED'; note = res?.error ?? 'n8n refused'; }
      else note = res.messageId ?? null;
    } catch (e) {
      status = 'FAILED';
      note = (e as Error).message;
    }
    await prisma.$executeRawUnsafe(`UPDATE sale_item_notices SET status = $1, note = $2, sent_at = CASE WHEN $1 = 'SENT' THEN now() ELSE sent_at END WHERE id = $3`, status, note?.slice(0, 500) ?? null, id);
    await prisma.editLog.create({
      data: { tableName: 'sale_item_notices', recordId: id, fieldName: 'mail', oldValue: null, newValue: `${status === 'SENT' ? `mailed to ${to.join(', ')}` : `mail ${status}${note ? ` – ${note}` : ''}`} – ${ctx.refKey}: ${lines.length} sale item line(s)`.slice(0, 2000), userName: `Sale items (auto) – ${ctx.by}` },
    });
    return status;
  } catch (e) {
    console.error('[sale items] notice failed', e);
    return 'FAILED';
  }
}

/**
 * Docket item BOM: sale-item lines clubbed in the structure BOM are set Not in scope (never costed – RM,
 * VA, zinc, freight – nor copied to the order BOM / indent). Each change in edit_logs. Returns the lines set.
 */
export async function applyItemBomSaleScope(tx: Prisma.TransactionClient, bomId: number, rules?: SaleItemRules): Promise<number> {
  const r = rules ?? (await loadSaleItemRules(tx));
  const bom = await tx.itemBom.findUnique({ where: { id: bomId }, select: { drawingRef: true, itemId: true, lines: { orderBy: { rowNo: 'asc' } }, groups: { select: { id: true, drawingNo: true } } } });
  if (!bom) return 0;
  const uom = (await tx.itemTable.findUnique({ where: { id: bom.itemId }, select: { uom: true } }))?.uom ?? null;
  const hits = itemBomSaleItems({ ...bom, quoteUnit: uom }, r);
  let n = 0;
  for (const [i, h] of hits) {
    const l = bom.lines[i];
    if (l.scope === 'NOT_IN_SCOPE') continue;
    await tx.itemBomLine.update({ where: { id: l.id }, data: { scope: 'NOT_IN_SCOPE' } });
    await tx.editLog.create({ data: { tableName: 'item_bom_lines', recordId: l.id, fieldName: 'scope', oldValue: l.scope, newValue: `NOT_IN_SCOPE – ${saleItemBadge(h.unit)} (${h.reason})`.slice(0, 2000), userName: 'Sale items (auto)' } });
    n++;
  }
  return n;
}

/** Order BOM saved with sale-item rows: log on the upload (edit_logs) and mail once. Call after the transaction. */
export async function afterOrderBomSaved(uploadId: number, orderId: number, lines: SaleLine[], by: string): Promise<void> {
  if (!lines.length) return;
  try {
    const o = await prisma.order.findUnique({ where: { id: orderId }, select: { poNumber: true } });
    await prisma.editLog.create({
      data: { tableName: 'bom_uploads', recordId: uploadId, fieldName: 'sale_items', oldValue: null, newValue: `Sale item(s) left out of the fabricated structure: ${lines.map((l) => `${l.markNo ?? `row ${l.rowNo ?? '?'}`} (${l.reason})`).join('; ')}`.slice(0, 2000), userName: `Sale items (auto) – ${by}` },
    });
    await notifySaleItems({ refKey: `ORDER_BOM:${uploadId}`, refLabel: `PO ${o?.poNumber ?? orderId}`, orderId, by }, lines);
  } catch (e) {
    console.error('[sale items] order BOM note failed', e);
  }
}
