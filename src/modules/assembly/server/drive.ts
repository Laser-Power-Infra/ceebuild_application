import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { N8N_USER, callN8n, n8nConfigured } from '@/lib/n8n';
import { clientLabel } from '@/lib/orders/clientRef';
import { gmailThreadLink } from '@/lib/orders/mailThreads';
import { orderFolderName } from '@/lib/orderExec/driveFolders';
import { boolSetting } from '@/lib/orderExec/settings';
import { todayYmd } from '@/lib/approvals/register';
import {
  AD_DRIVE_FOLDER_KEY,
  adDriveRequest,
  adMailBody,
  adMailSubject,
  defaultRecipients,
  mailDecision,
  missingFiles,
  parseDriveResult,
  requestDriveUpload,
  splitMails,
  subFolderName,
  type DriveResult,
  type MailItem,
  type ShareFileIn,
} from '@/lib/assembly/driveShare';
import { recordAppWrite } from '@/modules/orderExec/server/drive';
import { execSettings } from '@/modules/orderExec/server/common';
import { mailGuard } from '@/modules/bomCheck/server/mail';
import { MAIL_FROM } from '@/modules/inspection/server/calls';
import { logSent } from '@/modules/approvals/server/register';

// WP4 (Puja 01-12-2026, AD mail A5): the current ADs (full PDF + compressed copy < 3 MB) are uploaded to
// the order's Drive folder "04 Production / assembly drawings" by the n8n workflow "order-drive-upload"
// (anyone with link = editor, download allowed); the Drive ids / links go to the approval register; a
// mail with the links is drafted on the order's Drawings thread. AD_LINK_MAIL_AUTO_SEND (default false)
// = draft only, a person presses Send (n8n "ceebuild-send-mail" with the thread id) or marks it sent.

const TABLE = 'ad_drive_shares';
const ASSEMBLY = 'ASSEMBLY';
const t = (v: unknown, max = 500) => String(v ?? '').trim().slice(0, max) || null;
const dmy = (ymd: string) => ymd.split('-').reverse().join('-');

async function log(user: AuthUser | typeof N8N_USER | null, id: number, field: string, oldValue: unknown, newValue: unknown) {
  const s = (v: unknown) => (v === null || v === undefined ? null : typeof v === 'string' ? v : JSON.stringify(v));
  await prisma.editLog.create({ data: { tableName: TABLE, recordId: id, fieldName: field, oldValue: s(oldValue), newValue: s(newValue), ...(user ? auditUser(user as AuthUser) : { userName: 'system' }) } });
}

interface AdMetaLite {
  prefix?: string;
  liteFileId?: number | null;
  liteSizeBytes?: number | null;
  disclaimers?: string[];
}

async function drawingsThread(orderId: number) {
  return prisma.orderMailThread.findFirst({ where: { orderId, removed: false, category: 'Drawings' }, orderBy: [{ lastDate: { sort: 'desc', nulls: 'last' } }, { id: 'desc' }] });
}

// ------------------------------------------------------------------ view

export interface AdDriveShareView {
  id: number;
  status: string;
  createdAt: string;
  requestedBy: string | null;
  folderUrl: string | null;
  error: string | null;
  files: { fileId: number; variant: string; docNo: string; rev: string; fileName: string; url: string | null }[];
  threadId: string | null;
  threadLink: string | null;
  mailTo: string | null;
  mailCc: string | null;
  mailSubject: string | null;
  mailBody: string | null;
  mailStatus: string;
  mailNote: string | null;
  mailSentAt: string | null;
  mailSentBy: string | null;
}
export interface AdDriveState {
  uploadEnabled: boolean;
  autoSend: boolean;
  n8n: boolean;
  thread: { threadId: string; subject: string | null; link: string } | null;
  defaultTo: string[];
  shares: AdDriveShareView[];
}

type ShareRow = Awaited<ReturnType<typeof prisma.adDriveShare.findMany>>[number];
const filesOf = (r: ShareRow) => (Array.isArray(r.files) ? (r.files as unknown as ShareFileIn[]) : []);
const driveOf = (r: ShareRow) => (Array.isArray(r.driveFiles) ? (r.driveFiles as unknown as DriveResult['files']) : []);

function toView(r: ShareRow): AdDriveShareView {
  const d = new Map(driveOf(r).map((x) => [x.fileId, x.url]));
  return {
    id: r.id,
    status: r.status,
    createdAt: r.createdAt.toISOString(),
    requestedBy: r.requestedByName,
    folderUrl: r.folderUrl,
    error: r.error,
    files: filesOf(r).map((f) => ({ fileId: f.fileId, variant: f.variant, docNo: f.docNo, rev: f.rev, fileName: f.fileName, url: d.get(f.fileId) ?? null })),
    threadId: r.threadId,
    threadLink: r.threadId ? gmailThreadLink(r.threadId) : null,
    mailTo: r.mailTo,
    mailCc: r.mailCc,
    mailSubject: r.mailSubject,
    mailBody: r.mailBody,
    mailStatus: r.mailStatus,
    mailNote: r.mailNote,
    mailSentAt: r.mailSentAt?.toISOString() ?? null,
    mailSentBy: r.mailSentByName,
  };
}

export async function adDriveState(orderId: number): Promise<AdDriveState> {
  const [s, thread, order, rows] = await Promise.all([
    execSettings(),
    drawingsThread(orderId),
    prisma.order.findUnique({ where: { id: orderId }, select: { contactEmail: true } }),
    prisma.adDriveShare.findMany({ where: { orderId, deletedAt: null }, orderBy: { id: 'desc' }, take: 20 }),
  ]);
  return {
    uploadEnabled: boolSetting(s, 'AD_DRIVE_UPLOAD_ENABLED'),
    autoSend: boolSetting(s, 'AD_LINK_MAIL_AUTO_SEND'),
    n8n: n8nConfigured(),
    thread: thread ? { threadId: thread.threadId, subject: thread.subject, link: gmailThreadLink(thread.threadId) } : null,
    defaultTo: defaultRecipients(thread?.participants, order?.contactEmail),
    shares: rows.map(toView),
  };
}

// ------------------------------------------------------------------ upload

/**
 * Upload the current ADs (all, or the given prefixes; AD-00 always with them) to Drive through n8n.
 * Input: { prefixes?: string[], sentTo?, sentCc? }. n8n answers synchronously with the Drive ids, or
 * later through /api/n8n/ad-drive-upload.
 */
export async function requestAdDriveUpload(orderId: number, input: Record<string, unknown>, user: AuthUser) {
  const s = await execSettings();
  if (!boolSetting(s, 'AD_DRIVE_UPLOAD_ENABLED')) throw new UserError('Drive upload is switched off (Execution settings AD_DRIVE_UPLOAD_ENABLED). Use "Mark as sent to client" with the in-app links.');
  if (!n8nConfigured()) throw new UserError('n8n is not set up on this server (N8N_WEBHOOK_URL / N8N_WEBHOOK_KEY).');
  const order = await prisma.order.findUnique({ where: { id: orderId }, select: { id: true, poNumber: true, docketNo: true, client: true, state: true, project: true, endClient: true, scheme: true, poDate: true, contactEmail: true } });
  if (!order) throw new UserError('Order not found.');
  const want = (Array.isArray(input.prefixes) ? input.prefixes : []).map(String);
  const ads = await prisma.drawingFile.findMany({ where: { orderId, kind: ASSEMBLY, status: 'CURRENT' }, orderBy: { drawingNo: 'asc' } });
  const pick = ads.filter((f) => !want.length || want.includes(String(f.itemKey ?? '').replace(/^AD:/, '')));
  if (!pick.length) throw new UserError('Generate the assembly drawings first.');
  const liteIds = pick.map((f) => ((f.meta ?? {}) as AdMetaLite).liteFileId).filter((x): x is number => !!x);
  const lites = new Map((await prisma.drawingFile.findMany({ where: { id: { in: liteIds } } })).map((l) => [l.id, l]));
  const files: ShareFileIn[] = [];
  for (const f of pick) {
    const m = (f.meta ?? {}) as AdMetaLite;
    const title = m.prefix === '00' ? 'Index of assembly drawings' : `Assembly drawing ${m.prefix ?? ''}`.trim();
    files.push({ fileId: f.id, variant: 'FULL', docNo: f.drawingNo, rev: f.revision, title, fileName: f.fileName, sizeBytes: f.sizeBytes });
    const l = m.liteFileId ? lites.get(m.liteFileId) : null;
    if (l) files.push({ fileId: l.id, variant: 'LITE', docNo: f.drawingNo, rev: f.revision, title, fileName: l.fileName, sizeBytes: l.sizeBytes });
  }
  const thread = await drawingsThread(orderId);
  const to = splitMails(input.sentTo);
  const row = await prisma.adDriveShare.create({
    data: {
      orderId,
      files: files as unknown as Prisma.InputJsonValue,
      threadId: thread?.threadId ?? null,
      mailTo: (to.length ? to : defaultRecipients(thread?.participants, order.contactEmail)).join(', ') || null,
      mailCc: splitMails(input.sentCc).join(', ') || null,
      requestedByName: user.name,
    },
  });
  await log(user, row.id, 'ALL_FIELDS', 'NONE (New Record)', { orderId, files: files.map((f) => `${f.docNo} ${f.rev} ${f.variant}`) });
  const folder = await prisma.orderDriveFolder.findUnique({ where: { orderId_folderKey: { orderId, folderKey: AD_DRIVE_FOLDER_KEY } } });
  const payload = adDriveRequest({
    requestId: row.id,
    orderId,
    poNumber: order.poNumber,
    docketNo: order.docketNo,
    client: clientLabel(order) || order.client,
    parentFolderId: folder?.driveFolderId ?? null,
    parentName: orderFolderName({ poNumber: order.poNumber, docketNo: order.docketNo, client: order.client }),
    subFolderName: subFolderName(pick.map((f) => f.revision), dmy(todayYmd())),
    appBaseUrl: process.env.NEXTAUTH_URL ?? '',
    files,
  });
  let result: DriveResult | null;
  try {
    ({ result } = await requestDriveUpload((path, p) => callN8n(path, p, AbortSignal.timeout(120_000)), payload));
  } catch (e) {
    const msg = (e as Error).message.slice(0, 500);
    await prisma.adDriveShare.update({ where: { id: row.id }, data: { status: 'FAILED', error: msg, updatedAt: new Date() } });
    await log(user, row.id, 'status', 'REQUESTED', `FAILED: ${msg}`);
    throw new UserError(`Drive upload failed: ${msg}`);
  }
  if (!result) return { id: row.id, status: 'REQUESTED', note: 'Sent to n8n – the Drive links appear when the upload is done.' };
  const r = await applyAdDriveResult(row.id, result, user);
  return { id: row.id, ...r };
}

/** n8n callback (/api/n8n/ad-drive-upload). */
export async function adDriveCallback(body: Record<string, unknown>) {
  const result = parseDriveResult(body);
  const id = Number(body.requestId);
  if (!Number.isInteger(id) || id <= 0) throw new UserError('requestId missing.');
  if (!result) throw new UserError('No result: send files [{ fileId, driveFileId, url }] or error.');
  return applyAdDriveResult(id, result, N8N_USER);
}

/** Store the Drive result: share UPLOADED / FAILED, register links, mail draft (sent when auto-send is on). */
export async function applyAdDriveResult(id: number, result: DriveResult, user: AuthUser | typeof N8N_USER) {
  const row = await prisma.adDriveShare.findUnique({ where: { id } });
  if (!row || row.deletedAt) throw new UserError('Upload request not found.');
  if (row.status === 'UPLOADED') return { status: 'UPLOADED', mailStatus: row.mailStatus, note: 'Already recorded.' };
  const files = filesOf(row);
  const missing = missingFiles(files, result.files);
  if (result.error || missing.length) {
    const error = result.error ?? `Not uploaded: ${missing.join(', ')}`;
    await prisma.adDriveShare.update({ where: { id }, data: { status: 'FAILED', error: error.slice(0, 1000), driveFiles: result.files as unknown as Prisma.InputJsonValue, updatedAt: new Date() } });
    await log(user, id, 'status', row.status, `FAILED: ${error}`);
    return { status: 'FAILED', mailStatus: row.mailStatus, note: error };
  }
  const order = await prisma.order.findUniqueOrThrow({ where: { id: row.orderId }, select: { poNumber: true, docketNo: true, client: true, state: true, project: true, endClient: true, scheme: true, poDate: true } });
  const url = new Map(result.files.map((f) => [f.fileId, f]));
  // Register: Drive links on the entries already logged for these drawings (doc no. + rev).
  const items: MailItem[] = [];
  for (const f of files.filter((x) => x.variant === 'FULL')) {
    const lite = files.find((x) => x.variant === 'LITE' && x.docNo === f.docNo && x.rev === f.rev);
    const full = url.get(f.fileId)!;
    const liteUrl = lite ? (url.get(lite.fileId)?.url ?? null) : null;
    const meta = ((await prisma.drawingFile.findUnique({ where: { id: f.fileId }, select: { meta: true } }))?.meta ?? {}) as AdMetaLite;
    items.push({ docNo: f.docNo, rev: f.rev, title: f.title, url: full.url, liteUrl, liteSizeBytes: lite?.sizeBytes ?? null, disclaimers: meta.disclaimers ?? [] });
    const reg = await prisma.approvalRegister.findMany({ where: { orderId: row.orderId, docType: 'AD', docNo: f.docNo, rev: f.rev } });
    for (const r of reg) {
      await prisma.approvalRegister.update({ where: { id: r.id }, data: { driveFileId: full.driveFileId, driveLink: full.url, driveLiteLink: liteUrl, fileLink: full.url, updatedByName: user.name } });
      await prisma.editLog.create({ data: { tableName: 'approval_register', recordId: r.id, fieldName: 'drive_link', oldValue: r.driveLink ?? r.fileLink, newValue: full.url, ...auditUser(user as AuthUser) } });
    }
  }
  const thread = row.threadId ? await prisma.orderMailThread.findFirst({ where: { orderId: row.orderId, threadId: row.threadId } }) : null;
  const subject = adMailSubject(thread?.subject ?? null, { poNumber: order.poNumber, client: clientLabel(order) || order.client });
  const body = adMailBody(order, result.folderUrl, items);
  const s = await execSettings();
  const decision = mailDecision({ autoSend: boolSetting(s, 'AD_LINK_MAIL_AUTO_SEND'), threadId: row.threadId, to: splitMails(row.mailTo), mailGuard: mailGuard() });
  await prisma.adDriveShare.update({
    where: { id },
    data: { status: 'UPLOADED', error: null, folderId: result.folderId, folderUrl: result.folderUrl, driveFiles: result.files as unknown as Prisma.InputJsonValue, mailSubject: subject, mailBody: body, mailStatus: decision.status, mailNote: decision.reason, updatedAt: new Date() },
  });
  await recordAppWrite(row.orderId, AD_DRIVE_FOLDER_KEY);
  await log(user, id, 'status', row.status, { status: 'UPLOADED', folderUrl: result.folderUrl, files: result.files.length, mail: decision.status });
  if (decision.send) {
    try {
      await sendAdMail(id, {}, user);
      return { status: 'UPLOADED', mailStatus: 'SENT', note: decision.reason };
    } catch (e) {
      return { status: 'UPLOADED', mailStatus: 'DRAFT', note: `Uploaded; mail not sent: ${(e as Error).message}` };
    }
  }
  return { status: 'UPLOADED', mailStatus: decision.status, note: decision.reason };
}

// ------------------------------------------------------------------ mail

/** Register entries for a sent link mail (date, to / cc, thread, Drive link; older revisions superseded). */
async function logRegister(row: ShareRow, user: AuthUser | typeof N8N_USER) {
  const files = filesOf(row);
  const drive = new Map(driveOf(row).map((d) => [d.fileId, d]));
  for (const f of files.filter((x) => x.variant === 'FULL')) {
    const full = drive.get(f.fileId);
    const lite = files.find((x) => x.variant === 'LITE' && x.docNo === f.docNo && x.rev === f.rev);
    const liteUrl = lite ? (drive.get(lite.fileId)?.url ?? null) : null;
    const meta = ((await prisma.drawingFile.findUnique({ where: { id: f.fileId }, select: { meta: true } }))?.meta ?? {}) as AdMetaLite;
    const { id } = await logSent(
      {
        orderId: row.orderId,
        docType: 'AD',
        docNo: f.docNo,
        rev: f.rev,
        title: f.title,
        dateSent: new Date(`${todayYmd()}T00:00:00Z`),
        sentTo: row.mailTo,
        sentCc: row.mailCc,
        mailThreadLink: row.threadId ? gmailThreadLink(row.threadId) : null,
        fileLink: full?.url ?? null,
        disclaimer: meta.disclaimers?.length ? meta.disclaimers.join(' | ') : null,
        source: 'APP',
        sourceRef: `drawing_file:${f.fileId}`,
        remarks: `Drive upload #${row.id}`,
      },
      user as AuthUser,
    );
    if (full) await prisma.approvalRegister.update({ where: { id }, data: { driveFileId: full.driveFileId, driveLink: full.url, driveLiteLink: liteUrl } });
  }
}

async function editableDraft(id: number) {
  const row = await prisma.adDriveShare.findUnique({ where: { id } });
  if (!row || row.deletedAt) throw new UserError('Upload not found.');
  if (row.status !== 'UPLOADED') throw new UserError('The drawings are not on Drive yet.');
  if (row.mailStatus === 'SENT') throw new UserError('The mail is already sent.');
  return row;
}

/** Edit the draft (to / cc / subject / body) before sending. */
export async function updateAdMailDraft(id: number, input: Record<string, unknown>, user: AuthUser) {
  const row = await editableDraft(id);
  const data: Record<string, string | null> = {};
  if ('mailTo' in input) data.mailTo = splitMails(input.mailTo).join(', ') || null;
  if ('mailCc' in input) data.mailCc = splitMails(input.mailCc).join(', ') || null;
  if ('mailSubject' in input) data.mailSubject = t(input.mailSubject, 500);
  if ('mailBody' in input) data.mailBody = t(input.mailBody, 20000);
  for (const [k, v] of Object.entries(data)) await log(user, id, k, (row as Record<string, unknown>)[k] ?? null, v);
  await prisma.adDriveShare.update({ where: { id }, data: { ...data, updatedAt: new Date() } });
  return { id };
}

/**
 * Send the link mail on the order's Drawings thread (n8n "ceebuild-send-mail" with threadId = reply on
 * the thread). Pressed by a person, or right after the upload when AD_LINK_MAIL_AUTO_SEND is on.
 */
export async function sendAdMail(id: number, _input: Record<string, unknown>, user: AuthUser | typeof N8N_USER) {
  const row = await editableDraft(id);
  const to = splitMails(row.mailTo);
  const cc = splitMails(row.mailCc).filter((x) => !to.includes(x));
  if (!to.length) throw new UserError('Give the "To" address first.');
  const guard = mailGuard();
  if (guard) throw new UserError(`Mail not sent: ${guard}. Send it from Gmail and use "Mark as sent".`);
  let res: { ok?: boolean; messageId?: string; error?: string } | null;
  try {
    res = await callN8n<{ ok?: boolean; messageId?: string; error?: string }>(
      'ceebuild-send-mail',
      { from: MAIL_FROM, to, cc, subject: row.mailSubject, body: row.mailBody, threadId: row.threadId, attachments: [], ref: { kind: 'AD_DRIVE_LINKS', shareId: id, orderId: row.orderId } },
      AbortSignal.timeout(60_000),
    );
  } catch (e) {
    throw new UserError(`Mail not sent (${(e as Error).message.slice(0, 200)}). The draft is kept.`);
  }
  if (!res || res.ok === false) throw new UserError(`n8n did not send the mail${res?.error ? `: ${res.error}` : ''}. The draft is kept.`);
  await markSent(row, user, 'N8N', res.messageId ?? null);
  return { id, to, cc };
}

/** The mail was sent by hand from Gmail (on the thread). */
export async function markAdMailSent(id: number, user: AuthUser) {
  const row = await editableDraft(id);
  if (!splitMails(row.mailTo).length) throw new UserError('Give the "To" address it was sent to.');
  await markSent(row, user, 'MANUAL', null);
  return { id };
}

async function markSent(row: ShareRow, user: AuthUser | typeof N8N_USER, mode: 'N8N' | 'MANUAL', messageId: string | null) {
  await prisma.adDriveShare.update({ where: { id: row.id }, data: { mailStatus: 'SENT', mailMessageId: messageId, mailSentAt: new Date(), mailSentByName: user.name, mailNote: mode === 'N8N' ? 'Mailed on the Drawings thread.' : 'Sent by hand (marked).', updatedAt: new Date() } });
  await log(user, row.id, 'mail_status', row.mailStatus, `SENT (${mode})${messageId ? ` ${messageId}` : ''} to ${row.mailTo}`);
  await logRegister({ ...row, mailStatus: 'SENT' }, user);
}

/** Soft delete (a wrong / failed upload request). */
export async function removeAdDriveShare(id: number, user: AuthUser) {
  const row = await prisma.adDriveShare.findUnique({ where: { id } });
  if (!row || row.deletedAt) throw new UserError('Upload not found.');
  if (row.mailStatus === 'SENT') throw new UserError('The link mail was sent – it stays on record.');
  await prisma.adDriveShare.update({ where: { id }, data: { deletedAt: new Date(), updatedAt: new Date() } });
  await log(user, id, 'deleted_at', null, new Date().toISOString());
  return { id };
}

/** n8n file download (GET /api/n8n/drawing-file?id=): only files of an open upload request. */
export async function sharedFileForN8n(fileId: number) {
  const open = await prisma.adDriveShare.findMany({ where: { status: { in: ['REQUESTED', 'FAILED'] }, deletedAt: null }, select: { files: true }, orderBy: { id: 'desc' }, take: 200 });
  const allowed = open.some((r) => (Array.isArray(r.files) ? (r.files as unknown as ShareFileIn[]) : []).some((f) => f.fileId === fileId));
  if (!allowed) return null;
  return prisma.drawingFile.findUnique({ where: { id: fileId }, select: { s3Key: true, fileName: true, mimeType: true } });
}
