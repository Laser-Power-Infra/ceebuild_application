/**
 * Assembly drawings to Google Drive + link mailed on the order's Drawings thread (Puja 01-12-2026,
 * AD mail A5: "one PDF per drawing, plus a compressed copy under 3 MB. Upload to a Drive folder shared
 * 'anyone with link – editor' (download allowed), and mail the link on the order thread").
 *
 * The Drive side is an n8n workflow (webhook "order-drive-upload", same link as "order-drive-folders");
 * the mail goes through the app's mail path ("ceebuild-send-mail") with the Gmail thread id. Pure module:
 * request payload, response parsing, mail text, statuses. The webhook call is injected (tests mock it).
 */

export const AD_DRIVE_WEBHOOK = 'order-drive-upload';
export const AD_DRIVE_CALLBACK = '/api/n8n/ad-drive-upload';
export const AD_DRIVE_FILE_PATH = '/api/n8n/drawing-file';
/** Order Drive sub-folder the ADs go into (spec 7C list). */
export const AD_DRIVE_FOLDER_KEY = '04_PROD_DRG';
export const AD_DRIVE_SHARE = { type: 'anyone', role: 'writer', allowDownload: true } as const;

export type ShareStatus = 'REQUESTED' | 'UPLOADED' | 'FAILED';
/** NONE until uploaded; DRAFT = waits for a person (auto-send off / no thread / mail blocked); SENT. */
export type MailStatus = 'NONE' | 'DRAFT' | 'SENT' | 'FAILED';

export interface ShareFileIn {
  /** drawing_files.id of the full-quality PDF or of its compressed copy. */
  fileId: number;
  variant: 'FULL' | 'LITE';
  docNo: string;
  rev: string;
  title: string;
  fileName: string;
  sizeBytes: number | null;
}

export interface DriveRequestInput {
  requestId: number;
  orderId: number;
  poNumber: string;
  docketNo: string | null;
  client: string | null;
  /** The order's "04 Production / assembly drawings" folder when n8n has created it, else null. */
  parentFolderId: string | null;
  parentName: string;
  subFolderName: string;
  appBaseUrl: string;
  files: ShareFileIn[];
}

/** Payload of the n8n "order-drive-upload" webhook (contract in CHANGELOG 2026-12-03 r3 – AD to Drive). */
export function adDriveRequest(i: DriveRequestInput) {
  const base = i.appBaseUrl.replace(/\/+$/, '');
  return {
    requestId: i.requestId,
    orderId: i.orderId,
    poNumber: i.poNumber,
    docketNo: i.docketNo,
    folder: { key: AD_DRIVE_FOLDER_KEY, parentFolderId: i.parentFolderId, parentName: i.parentName, name: i.subFolderName },
    share: AD_DRIVE_SHARE,
    files: i.files.map((f) => ({
      fileId: f.fileId,
      variant: f.variant,
      docNo: f.docNo,
      rev: f.rev,
      title: f.title,
      name: f.fileName,
      sizeBytes: f.sizeBytes,
      mimeType: 'application/pdf',
      // GET with header x-api-key: N8N_API_KEY (same key as the other /api/n8n routes).
      download: `${base}${AD_DRIVE_FILE_PATH}?id=${f.fileId}`,
    })),
    callback: AD_DRIVE_CALLBACK,
  };
}
export type DriveRequest = ReturnType<typeof adDriveRequest>;

export interface DriveFileOut {
  fileId: number;
  driveFileId: string;
  url: string;
}
export interface DriveResult {
  requestId: number | null;
  folderId: string | null;
  folderUrl: string | null;
  files: DriveFileOut[];
  error: string | null;
}

const s = (v: unknown) => (v === null || v === undefined ? '' : String(v).trim());

/** Drive file id from a Drive link (…/file/d/<id>/…, ?id=<id>, …/folders/<id>). */
export function driveIdFromUrl(url: string | null | undefined): string | null {
  const u = s(url);
  const m = u.match(/\/(?:file\/d|folders)\/([A-Za-z0-9_-]{10,})/) ?? u.match(/[?&]id=([A-Za-z0-9_-]{10,})/);
  return m ? m[1] : null;
}
export const driveFileUrl = (id: string) => `https://drive.google.com/file/d/${id}/view?usp=sharing`;

/**
 * n8n reply (synchronous) or callback body:
 *   { requestId, ok?: false, error?, folderId?, folderUrl?, files: [{ fileId, driveFileId?, url? }] }
 * Files without a Drive id or link are left out. Returns null when the reply carries no result yet
 * (n8n accepted the job and will post to the callback).
 */
export function parseDriveResult(body: unknown): DriveResult | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const b = body as Record<string, unknown>;
  const requestId = Number(b.requestId) || null;
  const error = b.ok === false || s(b.error) ? s(b.error) || 'n8n reported a failure' : null;
  const files: DriveFileOut[] = [];
  for (const f of Array.isArray(b.files) ? (b.files as Record<string, unknown>[]) : []) {
    const fileId = Number(f?.fileId);
    const url = s(f?.url) || s(f?.webViewLink);
    const driveFileId = s(f?.driveFileId) || s(f?.id) || driveIdFromUrl(url) || '';
    if (!Number.isInteger(fileId) || fileId <= 0 || !driveFileId) continue;
    files.push({ fileId, driveFileId, url: url || driveFileUrl(driveFileId) });
  }
  const folderUrl = s(b.folderUrl) || null;
  const folderId = s(b.folderId) || driveIdFromUrl(folderUrl) || null;
  if (!error && !files.length && !folderId) return null;
  return { requestId, folderId, folderUrl: folderUrl ?? (folderId ? `https://drive.google.com/drive/folders/${folderId}` : null), files, error };
}

/** Every requested file came back (otherwise the share is FAILED with the missing names). */
export function missingFiles(requested: { fileId: number; fileName: string }[], got: DriveFileOut[]): string[] {
  const have = new Set(got.map((g) => g.fileId));
  return requested.filter((r) => !have.has(r.fileId)).map((r) => r.fileName);
}

/**
 * Asks n8n to upload. `call` is callN8n in the app and a mock in tests. A synchronous result is parsed;
 * an accepted-only reply returns { result: null } (the callback completes it later).
 */
export async function requestDriveUpload(call: (path: string, payload: unknown) => Promise<unknown>, payload: DriveRequest): Promise<{ result: DriveResult | null }> {
  const res = await call(AD_DRIVE_WEBHOOK, payload);
  const result = parseDriveResult(res);
  return { result: result ? { ...result, requestId: result.requestId ?? payload.requestId } : null };
}

// ------------------------------------------------------------------ mail

export interface MailItem {
  docNo: string;
  rev: string;
  title: string;
  url: string | null;
  liteUrl: string | null;
  liteSizeBytes: number | null;
  disclaimers: string[];
}

const mbText = (b: number | null) => (b ? ` (${(b / 1048576).toFixed(1)} MB)` : '');

/** Reply subject on the thread ("Re: <thread subject>"), or a fresh one when the order has no thread. */
export function adMailSubject(threadSubject: string | null, o: { poNumber: string; client: string | null }): string {
  const t = s(threadSubject);
  if (t) return /^re:/i.test(t) ? t : `Re: ${t}`;
  return `CEEBUILD : ${o.client ? `${o.client} : ` : ''}Assembly drawings for approval – PO ${o.poNumber}`;
}

export function adMailBody(o: { poNumber: string; docketNo: string | null }, folderUrl: string | null, items: MailItem[]): string {
  const lines = [
    'Dear Sir,',
    '',
    `Please find below the item-wise assembly drawings against your PO No. ${o.poNumber} for your approval.`,
    'Each drawing is one PDF; a compressed copy (under 3 MB) is given for mail / phone viewing. The full-quality PDF is the reference.',
    '',
  ];
  for (const it of items) {
    lines.push(`${it.docNo} Rev ${it.rev} – ${it.title}`);
    if (it.url) lines.push(`  PDF: ${it.url}`);
    if (it.liteUrl) lines.push(`  Compressed copy${mbText(it.liteSizeBytes)}: ${it.liteUrl}`);
    for (const d of it.disclaimers) lines.push(`  DISCLAIMER: ${d}`);
  }
  if (folderUrl) lines.push('', `All drawings (Drive folder, download allowed): ${folderUrl}`);
  if (items.some((i) => i.disclaimers.length)) lines.push('', 'Items marked DISCLAIMER are excluded from supply until your written confirmation.');
  lines.push('', 'Kindly approve the drawings or send your comments on this mail.', '', 'Thanking you,', 'For Ceebuild Company Private Limited');
  return lines.join('\n');
}

/** Status of the mail drafted after the upload, and whether the app sends it right away. */
export function mailDecision(i: { autoSend: boolean; threadId: string | null; to: string[]; mailGuard: string | null }): { status: MailStatus; send: boolean; reason: string } {
  if (!i.to.length) return { status: 'DRAFT', send: false, reason: 'No "To" address – add it and send.' };
  if (!i.threadId) return { status: 'DRAFT', send: false, reason: 'The order has no Drawings mail thread – add it on Mail threads (or send as a new mail).' };
  if (!i.autoSend) return { status: 'DRAFT', send: false, reason: 'AD_LINK_MAIL_AUTO_SEND is OFF – draft only, a person sends it.' };
  if (i.mailGuard) return { status: 'DRAFT', send: false, reason: `Not mailed: ${i.mailGuard}.` };
  return { status: 'DRAFT', send: true, reason: 'Auto-send ON – mailed on the Drawings thread.' };
}

const OWN = /@(ceebuildcompany\.com|ceebuild\.in)$/i;
/** To = the client addresses on the thread (ours left out); falls back to the order contact mail. */
export function defaultRecipients(participants: string | null | undefined, contactEmail: string | null | undefined): string[] {
  const split = (v: string | null | undefined) => s(v).split(/[;,\s]+/).map((x) => x.replace(/^<|>$/g, '').toLowerCase()).filter((x) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x));
  const fromThread = split(participants).filter((a) => !OWN.test(a));
  const out = fromThread.length ? fromThread : split(contactEmail).filter((a) => !OWN.test(a));
  return [...new Set(out)].slice(0, 10);
}

export const splitMails = (v: unknown): string[] =>
  [...new Set(s(v).split(/[;,\s]+/).map((x) => x.toLowerCase()).filter((x) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x)))];

/** "AD Rev 0, R1 – 03-12-2026": the Drive sub-folder per send (order / revision). */
export function subFolderName(revs: string[], dmy: string): string {
  const r = [...new Set(revs)].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  return `AD ${r.length === 1 ? `Rev ${r[0]}` : `Revs ${r.join(', ')}`} – ${dmy}`;
}
