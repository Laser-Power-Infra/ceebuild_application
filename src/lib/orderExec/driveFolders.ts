/**
 * Order documents in Google Drive (spec 7C): one folder per order with 11 fixed sub-folders, shared
 * anyone-with-link EDITOR; master copies and locked final PDFs stay in the app (S3); edits made in
 * Drive outside the app are flagged. Folder names are pending Puja's final list (defaults below).
 * Pure module.
 */

export const ORDER_DRIVE_FOLDERS = [
  { key: '01_PO', name: '01 PO & amendments' },
  { key: '02_CONTRACT', name: '02 Contract review & deviations' },
  { key: '03_APPROVED_DRG', name: '03 Client approved drawings & GTP' },
  { key: '04_PROD_DRG', name: '04 Production / assembly drawings' },
  { key: '05_QAP', name: '05 QAP & quality records' },
  { key: '06_INDENT_PO', name: '06 Indents & purchase orders' },
  { key: '07_RM_TC', name: '07 RM receipts & test certificates' },
  { key: '08_INSPECTION', name: '08 Inspection calls, IR / MDCC' },
  { key: '09_DISPATCH', name: '09 Dispatch – invoice, LR, e-way, packing list' },
  { key: '10_BILLING', name: '10 Billing, payments, PBG / LC' },
  { key: '11_CORRESPONDENCE', name: '11 Correspondence & misc.' },
] as const;
export type DriveFolderKey = (typeof ORDER_DRIVE_FOLDERS)[number]['key'];

/** Name of the order's parent folder (no client names in supplier-facing places; this is internal). */
export function orderFolderName(o: { poNumber: string; docketNo: string | null; client: string | null }): string {
  const clean = (s: string) => s.replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim();
  return clean(`${o.docketNo ? `${o.docketNo} – ` : ''}PO ${o.poNumber}${o.client ? ` – ${o.client}` : ''}`).slice(0, 180);
}

/** A Drive change after the last change recorded by the app (more than 2 minutes later) = outside edit. */
export function isOutsideEdit(recorded: string | null, seen: string | null): boolean {
  if (!seen) return false;
  if (!recorded) return true;
  return Date.parse(seen) - Date.parse(recorded) > 2 * 60_000;
}

/** Payload for the n8n "order-drive-folders" workflow (creates the folders and posts the ids back). */
export function driveFolderRequest(o: { orderId: number; poNumber: string; docketNo: string | null; client: string | null }) {
  return {
    orderId: o.orderId,
    parentName: orderFolderName(o),
    share: { type: 'anyone', role: 'writer' },
    folders: ORDER_DRIVE_FOLDERS.map((f) => ({ key: f.key, name: f.name })),
    callback: '/api/n8n/order-drive-folders',
  };
}
