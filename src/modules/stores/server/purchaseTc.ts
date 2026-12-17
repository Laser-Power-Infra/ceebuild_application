import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { sectionKey as toSectionKey } from '@/lib/bom/parse';
import { parseHeatNos } from '@/lib/stores/tc';
import { addTcToReceipt, prepareTcFile, type TcFile } from './inward';

// Mill TC with the purchase line (Puja 17-12-2026, Bihar GI pipe: bought galvanised, no RM receipt in the app). The
// purchaser uploads the TC for an order + section when it comes with the purchase – before or without a receipt.
// It counts for the inspection call's "Mill TC / heat no" check, and when a receipt of that order + section is entered
// (or already there without a TC) the same file is attached to it as its mill TC by itself (no second upload).

const sql = Prisma.sql;
export interface PurchaseTcRow {
  id: number;
  orderId: number;
  sectionKey: string | null;
  sectionText: string | null;
  vendorName: string | null;
  purchaseRef: string | null;
  fileKey: string | null;
  fileName: string | null;
  tcNo: string | null;
  tcDate: string | null;
  heatNos: string | null;
  remarks: string | null;
  receiptId: number | null;
  createdByName: string | null;
  createdAt: string;
}

export async function purchaseTcReady(): Promise<boolean> {
  const r = await prisma.$queryRaw<{ ok: boolean }[]>`SELECT to_regclass('purchase_tcs') IS NOT NULL AS ok`.catch(() => [{ ok: false }]);
  return !!r[0]?.ok;
}

const s = (v: unknown, n: number) => {
  const t = String(v ?? '').replace(/\s+/g, ' ').trim();
  return t ? t.slice(0, n) : null;
};

export async function listPurchaseTcs(orderId?: number | null): Promise<PurchaseTcRow[]> {
  if (!(await purchaseTcReady())) return [];
  const rows = await prisma.$queryRaw<Record<string, unknown>[]>(sql`SELECT * FROM purchase_tcs WHERE active ${orderId ? sql`AND order_id = ${orderId}` : sql``} ORDER BY id DESC LIMIT 200`);
  return rows.map((r) => ({
    id: Number(r.id), orderId: Number(r.order_id), sectionKey: (r.section_key as string) ?? null, sectionText: (r.section_text as string) ?? null,
    vendorName: (r.vendor_name as string) ?? null, purchaseRef: (r.purchase_ref as string) ?? null, fileKey: (r.file_key as string) ?? null, fileName: (r.file_name as string) ?? null,
    tcNo: (r.tc_no as string) ?? null, tcDate: r.tc_date instanceof Date ? r.tc_date.toISOString().slice(0, 10) : null, heatNos: (r.heat_nos as string) ?? null,
    remarks: (r.remarks as string) ?? null, receiptId: r.receipt_id === null ? null : Number(r.receipt_id), createdByName: (r.created_by_name as string) ?? null,
    createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
  }));
}

/** Sections (key + text) of the order's BOM, for the upload form. */
export async function orderSections(orderId: number): Promise<{ key: string; text: string }[]> {
  const up = await prisma.bomUpload.findFirst({ where: { orderId }, orderBy: { id: 'desc' }, select: { id: true } });
  if (!up) return [];
  const rows = await prisma.bomPiece.findMany({ where: { uploadId: up.id }, select: { section: true } });
  const out = new Map<string, string>();
  for (const r of rows) {
    const k = toSectionKey(r.section);
    if (k && !out.has(k)) out.set(k, r.section ?? k);
  }
  return [...out].map(([key, text]) => ({ key, text }));
}

/** Upload a mill TC for an order + section from the purchase (file, TC no., heat nos). Logged; attached to receipts at once. */
export async function addPurchaseTc(input: Record<string, unknown>, file: File | null, user: AuthUser): Promise<string> {
  if (!(await purchaseTcReady())) throw new UserError('Purchase TC table is not set up yet (migration 20261224210000_purchase_tcs) – it is set up by the app on its next start.');
  const orderId = Number(input.orderId);
  if (!Number.isInteger(orderId) || orderId <= 0) throw new UserError('Pick the order.');
  const sectionText = s(input.section, 100);
  const key = toSectionKey(sectionText);
  if (!sectionText || !key) throw new UserError('Pick the section (size) the TC is for.');
  const heats = parseHeatNos(String(input.heats ?? ''));
  const tcNo = s(input.tcNo, 60);
  if ((!file || file.size === 0) && !tcNo && !heats.length) throw new UserError('Attach the TC (photo / PDF), or type the TC no. / heat nos.');
  const f = file && file.size > 0 ? await prepareTcFile(file) : null;
  const tcDate = s(input.tcDate, 10);
  const [row] = await prisma.$queryRaw<{ id: number }[]>(sql`
    INSERT INTO purchase_tcs (order_id, section_key, section_text, vendor_name, purchase_ref, file_key, file_name, file_hash, tc_no, tc_date, heat_nos, remarks, created_by_name)
    VALUES (${orderId}, ${key}, ${sectionText}, ${s(input.vendor, 120)}, ${s(input.purchaseRef, 80)}, ${f?.fileKey ?? null}, ${f?.fileName ?? null}, ${f?.fileHash ?? null},
      ${tcNo}, ${tcDate && /^\d{4}-\d{2}-\d{2}$/.test(tcDate) ? tcDate : null}::date, ${heats.join(', ') || null}, ${s(input.remarks, 500)}, ${user.name})
    RETURNING id`);
  await prisma.editLog.create({ data: { tableName: 'purchase_tcs', recordId: row.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ orderId, section: sectionText, tcNo, heats, file: f?.fileName ?? null }).slice(0, 4000), ...auditUser(user) } });
  const n = await attachPurchaseTcs(orderId, user);
  return `Mill TC saved for ${sectionText}${heats.length ? ` (heat ${heats.join(', ')})` : ''}.${n ? ` Attached to ${n} receipt(s) of the order.` : ' It is attached to the receipt by itself when the material is entered.'}`;
}

/**
 * Attach the order's purchase TCs to its receipts of the same section that have no active TC yet (one receipt per TC).
 * Called after a purchase TC is saved and after every RM receipt; never throws.
 */
export async function attachPurchaseTcs(orderId: number, user: AuthUser): Promise<number> {
  if (!(await purchaseTcReady())) return 0;
  const open = (await listPurchaseTcs(orderId)).filter((t) => !t.receiptId && t.sectionKey);
  let n = 0;
  for (const t of open) {
    const rec = await prisma.$queryRaw<{ id: number }[]>(sql`SELECT r.id FROM rm_receipts r
      WHERE r.order_id = ${orderId} AND EXISTS (SELECT 1 FROM rm_receipt_lots l WHERE l.receipt_id = r.id AND l.section_key = ${t.sectionKey})
        AND NOT EXISTS (SELECT 1 FROM rm_tc_docs d WHERE d.receipt_id = r.id AND d.active)
      ORDER BY r.id LIMIT 1`).catch(() => []);
    if (!rec[0]) continue;
    try {
      const hash = t.fileKey ? (await prisma.$queryRaw<{ h: string | null }[]>(sql`SELECT file_hash AS h FROM purchase_tcs WHERE id = ${t.id}`))[0]?.h ?? null : null;
      const file: TcFile | null = t.fileKey ? { fileKey: t.fileKey, fileName: t.fileName ?? 'mill-tc', fileHash: hash, mime: null, buf: null } : null;
      const u = await addTcToReceipt(rec[0].id, file, { tcNo: t.tcNo, tcDate: t.tcDate, heats: t.heatNos ?? '', poRef: t.purchaseRef }, user);
      await prisma.$executeRaw(sql`UPDATE purchase_tcs SET receipt_id = ${rec[0].id}, tc_doc_id = ${u.docId} WHERE id = ${t.id}`);
      await prisma.editLog.create({ data: { tableName: 'purchase_tcs', recordId: t.id, fieldName: 'receipt_id', oldValue: null, newValue: `attached to receipt #${rec[0].id} (TC doc #${u.docId})`, ...auditUser(user) } });
      n++;
    } catch {
      /* the TC stays open on the purchase line; the inspection check still counts it */
    }
  }
  return n;
}

/** Heat nos per section from the order's purchase TCs (for the inspection call's mill TC check). */
export async function purchaseTcHeats(db: Prisma.TransactionClient | typeof prisma, orderId: number): Promise<{ sectionKey: string; heatNo: string | null }[]> {
  const ok = await db.$queryRaw<{ ok: boolean }[]>`SELECT to_regclass('purchase_tcs') IS NOT NULL AS ok`.catch(() => [{ ok: false }]);
  if (!ok[0]?.ok) return [];
  return db.$queryRaw<{ sectionKey: string; heatNo: string | null }[]>(sql`SELECT section_key AS "sectionKey", coalesce(nullif(heat_nos, ''), nullif(tc_no, '')) AS "heatNo"
    FROM purchase_tcs WHERE active AND order_id = ${orderId} AND section_key IS NOT NULL`);
}

/** Open orders for the purchase-TC form (works order no. + PO + client). */
export async function ordersForPurchaseTc(): Promise<{ id: number; label: string }[]> {
  const rows = await prisma.order.findMany({ where: { cancelStatus: null }, select: { id: true, poNumber: true, client: true, state: true }, orderBy: { id: 'desc' }, take: 300 });
  return rows.map((o) => ({ id: o.id, label: `WO-${o.id} · ${o.poNumber}${o.client ? ` · ${o.client}` : ''}${o.state ? ` (${o.state})` : ''}` }));
}
