import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { getObject } from '@/lib/s3';
import { sectionKey } from '@/lib/bom/parse';
import { tagSalePieces, type SaleLine } from '@/lib/bom/saleItems';
import { afterBomRead } from '@/lib/bom/scopeDb';
import { numSetting } from '@/lib/orderExec/settings';
import { drawingKey } from '@/lib/drawingmap/mapping';
import { attachmentKeys } from '@/lib/costing/attachBom';
import { blankCapture } from '@/lib/drawingCapture/capture';
import { LOW_CONFIDENCE, type CaptureResult, type DraftBom } from '@/lib/drawingCapture/types';
import {
  AUTO_READ_RULE,
  CATCHUP_AI_DEFAULT,
  DRAWING_READ_SOURCE,
  PENDING_AI,
  arrivalPlan,
  bomStateOf,
  indentStep,
  isAutoReadIndent,
  isReadDocKind,
  isReadDrawingFile,
  needsReading,
  readModeOf,
  type ArrivalPlan,
} from '@/lib/drawingCapture/autoRead';
import { arrivalKey, type ArrivalEvent } from './autoReadHook';
import { autoBuildCapture, captureStoredFile, readCaptureAgain, readFileOnce } from './service';

// Rule 242 (Puja 11-12-2026): drawings / approved drawings / GTP / BOM files read on arrival – the work behind
// readOnArrival (autoReadHook.ts). The reading is the existing capture (one AI reading per file hash, cached in
// drawing_ai_extracts; a BOM sheet is read by its columns), then the existing rules: draft BOM + part / assembly drawings
// on the capture (DRAFT until Satya validates, confidence per value), the order's DRAFT BOM upload + a DRAFT indent through
// the existing generation (stock first – rule 224, met from stock on issue – rule 237, supply-hold lines never indented,
// never issued from a draft BOM), the docket's BOM check (C1–C12, once per BOM version), the approved-sheet mapping. A ✓
// Correct BOM is never changed: an approved drawing goes to the BOM revision check (rule 232). Every step in edit_logs.

const sql = Prisma.sql;
export const READ_USER: AuthUser = { id: 0, username: 'auto-read', name: 'Auto read on arrival (rule 242)', role: 'User' } as AuthUser;
export const READ_LOG_FIELD = 'READ_ON_ARRIVAL (rule 242)';
/** Files stored from this date on are read by the catch-up job; older BOM files go through BOM_FILES_READ_1112. */
export const CATCHUP_FROM = '2026-12-11';

export type ArrivalStatus = 'DONE' | 'SKIPPED' | 'PENDING_AI' | 'LATER' | 'FAILED';
export interface ArrivalResult {
  key: string;
  orderId: number | null;
  docketId: number | null;
  file: string | null;
  status: ArrivalStatus;
  steps: string[];
  aiCalls: number;
  captureId: number | null;
  uploadId: number | null;
  indentNo: string | null;
}

export interface ArrivalCtx {
  user: AuthUser;
  /** AI readings left (catch-up job / maintenance run); none = read on arrival (no cap). */
  aiBudget?: { left: number };
}

const allowAi = (ctx: ArrivalCtx) => !ctx.aiBudget || ctx.aiBudget.left > 0;
const spend = (ctx: ArrivalCtx, n: number) => {
  if (ctx.aiBudget) ctx.aiBudget.left -= n;
};
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 300);

/** In-process guard: the same stored file is never processed twice at once (two saves in a row, a job + an upload). */
const g = globalThis as unknown as { __readOnArrivalBusy?: Set<string> };
const busy = (g.__readOnArrivalBusy ??= new Set<string>());

async function log(user: AuthUser, table: string, id: number, r: ArrivalResult) {
  await prisma.editLog
    .create({ data: { tableName: table, recordId: id, fieldName: READ_LOG_FIELD, oldValue: null, newValue: `${r.status}: ${r.file ?? ''} – ${r.steps.join(' · ')}`.slice(0, 5000), ...auditUser(user) } })
    .catch(() => undefined);
}

function result(key: string, file: string | null): ArrivalResult {
  return { key, orderId: null, docketId: null, file, status: 'DONE', steps: [], aiCalls: 0, captureId: null, uploadId: null, indentNo: null };
}

/** One arrival (see ArrivalEvent). Never throws: a failure is FAILED with the reason, logged. */
export async function processArrival(e: ArrivalEvent, ctxIn?: Partial<ArrivalCtx>): Promise<ArrivalResult> {
  const ctx: ArrivalCtx = { user: ctxIn?.user ?? READ_USER, aiBudget: ctxIn?.aiBudget };
  const key = arrivalKey(e);
  if (busy.has(key)) return { ...result(key, null), status: 'SKIPPED', steps: ['already being read'] };
  busy.add(key);
  try {
    switch (e.kind) {
      case 'ORDER_DOCUMENT':
        return await fromOrderDocument(e.documentId, e.why, ctx);
      case 'DRAWING_FILE':
        return await fromDrawingFile(e.drawingFileId, e.why, ctx);
      case 'BOM_UPLOAD':
        return await fromBomUpload(e.uploadId, e.why, ctx);
      case 'CAPTURE':
        return await fromCapture(e.captureId, e.why, ctx, !!e.retry);
      case 'DOCKET':
        return await fromDocket(e.docketId, e.why, ctx);
    }
  } catch (err) {
    const r = { ...result(key, null), status: 'FAILED' as const, steps: [msg(err)] };
    console.error('[read on arrival]', key, err);
    return r;
  } finally {
    busy.delete(key);
  }
}

// ------------------------------------------------------------------ sources

async function fromOrderDocument(documentId: number, why: string, ctx: ArrivalCtx): Promise<ArrivalResult> {
  const d = await prisma.orderDocument.findUnique({ where: { id: documentId }, select: { id: true, orderId: true, kind: true, fileName: true, s3Key: true, mimeType: true, createdAt: true } });
  const r = result(`od:${documentId}`, d?.fileName ?? null);
  if (!d) return { ...r, status: 'SKIPPED', steps: ['document not found'] };
  r.orderId = d.orderId;
  if (!isReadDocKind(d.kind)) return { ...r, status: 'SKIPPED', steps: [`${d.kind} document – not a drawing / GTP / BOM`] };
  if (!d.s3Key) return { ...r, status: 'SKIPPED', steps: ['no stored copy (Drive link only) – BOM_FILES_READ_1112 fetches Drive BOM files'] };
  const orderId = d.orderId;
  if (!orderId) return { ...r, status: 'SKIPPED', steps: ['not on an order yet (PO intake not confirmed) – read when the order is confirmed'] };
  // A drawing filed with the PO / mail becomes the order's approved drawing (or GTP) file first – the same rule as the
  // Drawings & mapping tab (syncOrderDocuments); the revision check and the sheet mapping need it.
  let drawingFile: { id: number; kind: string } | null = null;
  if (d.kind !== 'BOM') {
    const { syncOrderDocuments } = await import('@/modules/drawingmap/server/files');
    await syncOrderDocuments(orderId, null).catch((e) => r.steps.push(`approved drawing file: ${msg(e)}`));
    drawingFile = await prisma.drawingFile.findUnique({ where: { orderDocumentId: d.id }, select: { id: true, kind: true } });
  }
  // Filed from a mail: the mail date is when it arrived (an old mail filed today is not "newer" than the ✓ Correct BOM).
  const mail = (
    await prisma.$queryRaw<{ mail_date: Date | null; thread_id: string; sender: string | null }[]>(sql`SELECT mail_date, thread_id, sender FROM order_mail_files WHERE order_document_id = ${d.id} ORDER BY id DESC LIMIT 1`).catch(() => [])
  )[0];
  const out = await orderFile({ orderId, documentId: d.id, drawingFile, fileName: d.fileName, s3Key: d.s3Key, mimeType: d.mimeType, arrivedAt: mail?.mail_date ?? d.createdAt, why, mail: mail ? { threadId: mail.thread_id, mailDate: mail.mail_date, sender: mail.sender } : undefined }, ctx, r);
  await log(ctx.user, 'order_documents', d.id, out);
  return out;
}

async function fromDrawingFile(id: number, why: string, ctx: ArrivalCtx): Promise<ArrivalResult> {
  const f = await prisma.drawingFile.findUnique({ where: { id }, select: { id: true, kind: true, source: true, orderId: true, orderDocumentId: true, approvedDrawingId: true, drawingNo: true, revision: true, fileName: true, s3Key: true, mimeType: true, createdAt: true, status: true } });
  const r = result(`df:${id}`, f?.fileName ?? null);
  if (!f) return { ...r, status: 'SKIPPED', steps: ['drawing file not found'] };
  r.orderId = f.orderId;
  if (!isReadDrawingFile(f)) return { ...r, status: 'SKIPPED', steps: [`${f.kind} file – our own drawing, made from the BOM (not read)`] };
  // Filed from an order document: that document is the file (read once, by the document).
  if (f.orderDocumentId) return fromOrderDocument(f.orderDocumentId, why, ctx);
  const out = f.orderId
    ? await orderFile({ orderId: f.orderId, documentId: null, drawingFile: { id: f.id, kind: f.kind }, fileName: f.fileName, s3Key: f.s3Key, mimeType: f.mimeType, arrivedAt: f.createdAt, why }, ctx, r)
    : await libraryFile(f, ctx, r);
  await log(ctx.user, 'drawing_files', f.id, out);
  return out;
}

async function fromBomUpload(uploadId: number, why: string, ctx: ArrivalCtx): Promise<ArrivalResult> {
  const up = await prisma.bomUpload.findUnique({ where: { id: uploadId }, select: { id: true, orderId: true, fileName: true, status: true } });
  const r = result(`bu:${uploadId}`, up?.fileName ?? null);
  if (!up) return { ...r, status: 'SKIPPED', steps: ['BOM upload not found'] };
  r.orderId = up.orderId;
  r.uploadId = up.id;
  r.steps.push(why);
  const order = await prisma.order.findUnique({ where: { id: up.orderId }, select: { cancelStatus: true } });
  if (!order || order.cancelStatus) return { ...r, status: 'SKIPPED', steps: [...r.steps, 'order cancelled / closed'] };
  const ind = await draftIndentFor(up.orderId, up.id, ctx.user);
  r.steps.push(ind.note);
  r.indentNo = ind.indentNo;
  await log(ctx.user, 'bom_uploads', up.id, r);
  return r;
}

async function fromCapture(captureId: number, why: string, ctx: ArrivalCtx, retry: boolean): Promise<ArrivalResult> {
  const c = await prisma.drawingCapture.findUnique({ where: { id: captureId }, select: { id: true, orderId: true, itemId: true, documentId: true, fileName: true, s3Key: true, mimeType: true, createdAt: true, status: true, itemBomId: true, aiError: true } });
  const r = result(`cap:${captureId}`, c?.fileName ?? null);
  if (!c) return { ...r, status: 'SKIPPED', steps: ['capture not found'] };
  r.captureId = c.id;
  r.steps.push(why);
  // Read on Drawings › capture and the AI failed: the catch-up reads it again later (never twice in a row).
  if (!retry && needsReading(c.status)) {
    r.status = 'PENDING_AI';
    r.steps.push((c.aiError ?? PENDING_AI).slice(0, 400));
  } else if (c.itemId) {
    await afterItemCapture(c, ctx, r);
  } else if (c.orderId) {
    r.orderId = c.orderId;
    if (c.documentId) {
      const { syncOrderDocuments } = await import('@/modules/drawingmap/server/files');
      await syncOrderDocuments(c.orderId, null).catch(() => undefined);
    }
    const drawingFile = c.documentId ? await prisma.drawingFile.findUnique({ where: { orderDocumentId: c.documentId }, select: { id: true, kind: true } }) : null;
    await orderFile({ orderId: c.orderId, documentId: c.documentId, drawingFile, fileName: c.fileName, s3Key: c.s3Key ?? '', mimeType: c.mimeType, arrivedAt: c.createdAt, why, captureId: c.id }, ctx, r);
  }
  await log(ctx.user, 'drawing_captures', c.id, r);
  return r;
}

async function fromDocket(docketId: number, why: string, ctx: ArrivalCtx): Promise<ArrivalResult> {
  const d = await prisma.dockerPartyName.findUnique({ where: { id: docketId }, select: { id: true, docketNoQtnNo: true, attachments: true } });
  const r = result(`dk:${docketId}`, d?.docketNoQtnNo ?? null);
  r.docketId = docketId;
  if (!d) return { ...r, status: 'SKIPPED', steps: ['docket not found'] };
  r.steps.push(why);
  const keys = attachmentKeys(d.attachments);
  if (!keys.some((k) => readModeOf(k))) return { ...r, status: 'SKIPPED', steps: [...r.steps, 'no readable attachment (PDF / image / Excel)'] };
  if (!allowAi(ctx)) return { ...r, status: 'LATER', steps: [...r.steps, 'AI readings of this run used up – next run'] };
  try {
    const { bomFromAttachments } = await import('@/modules/costing/server/attachBom');
    const x = await bomFromAttachments(docketId, ctx.user);
    r.aiCalls = x.cached ? 0 : 1;
    spend(ctx, r.aiCalls);
    r.steps.push(`read ${x.files.length} attachment(s)${x.cached ? ' (cached reading)' : ''}: ${x.made} item BOM(s) made (DRAFT)${x.check ? `, BOM check ${x.check.status}` : ''}`);
  } catch (e) {
    const m = msg(e);
    // Every line already has a BOM / nothing readable = nothing to do; the AI failing = pending (the catch-up reads again).
    if (/already has a BOM|has no lines|no attachments|No readable attachment|not found/i.test(m)) {
      r.status = 'SKIPPED';
      r.steps.push(m);
    } else {
      r.status = 'PENDING_AI';
      r.steps.push(`${PENDING_AI}: ${m}`);
    }
  }
  await log(ctx.user, 'docket-party-name', docketId, r);
  return r;
}

// ------------------------------------------------------------------ order file

interface OrderFile {
  orderId: number;
  documentId: number | null;
  drawingFile: { id: number; kind: string } | null;
  fileName: string;
  s3Key: string;
  mimeType: string | null;
  arrivedAt: Date;
  why: string;
  /** The capture this event is about (Drawings › capture upload). */
  captureId?: number;
  /** Filed from an order mail (BOM revision check meta). */
  mail?: { threadId: string | null; mailDate: Date | null; sender: string | null };
}

/** Files of one order are read one after the other (two drawings arriving together never make two draft BOMs at once). */
const gl = globalThis as unknown as { __readOnArrivalOrders?: Map<number, Promise<unknown>> };
const orderQueue = (gl.__readOnArrivalOrders ??= new Map<number, Promise<unknown>>());
async function inOrderQueue<T>(orderId: number, fn: () => Promise<T>): Promise<T> {
  const next = (orderQueue.get(orderId) ?? Promise.resolve()).catch(() => undefined).then(fn);
  orderQueue.set(orderId, next);
  try {
    return await next;
  } finally {
    if (orderQueue.get(orderId) === next) orderQueue.delete(orderId);
  }
}

function orderFile(f: OrderFile, ctx: ArrivalCtx, r: ArrivalResult): Promise<ArrivalResult> {
  return inOrderQueue(f.orderId, () => orderFileNow(f, ctx, r));
}

async function orderFileNow(f: OrderFile, ctx: ArrivalCtx, r: ArrivalResult): Promise<ArrivalResult> {
  if (!r.steps.includes(f.why)) r.steps.push(f.why);
  const order = await prisma.order.findUnique({ where: { id: f.orderId }, select: { id: true, poNumber: true, cancelStatus: true, docketId: true } });
  r.docketId = order?.docketId ?? null;
  const [latest, capture, validated, sheet] = await Promise.all([
    prisma.bomUpload.findFirst({ where: { orderId: f.orderId }, orderBy: { id: 'desc' }, select: { id: true, status: true, source: true, confirmedAt: true } }),
    f.captureId
      ? prisma.drawingCapture.findUnique({ where: { id: f.captureId }, select: { id: true, status: true } })
      : f.s3Key
        ? prisma.drawingCapture.findFirst({ where: { orderId: f.orderId, OR: [...(f.documentId ? [{ documentId: f.documentId }] : []), { s3Key: f.s3Key }] }, orderBy: { id: 'desc' }, select: { id: true, status: true } })
        : null,
    prisma.drawingCapture.count({ where: { orderId: f.orderId, status: { in: ['VALIDATED', 'RELEASED'] }, ...(f.captureId ? { id: { not: f.captureId } } : {}) } }),
    prisma.bomUpload.findFirst({ where: { orderId: f.orderId, fileName: f.fileName.slice(0, 255) }, select: { id: true } }),
  ]);
  const plan = arrivalPlan({
    mode: readModeOf(f.fileName, f.mimeType),
    bom: bomStateOf(latest),
    orderLive: !!order && !order.cancelStatus,
    capture,
    validatedCapture: validated > 0,
    approvedDrawing: f.drawingFile?.kind === 'APPROVED',
    arrivedBeforeConfirm: !!(latest?.status === 'CORRECT' && latest.confirmedAt && f.arrivedAt <= latest.confirmedAt),
    sheetLoaded: !!sheet,
  });
  r.steps.push(plan.why);
  if (plan.action === 'SKIP') return { ...r, status: 'SKIPPED' };
  if (!f.s3Key) return { ...r, status: 'SKIPPED', steps: [...r.steps, 'no stored copy'] };

  if (plan.action === 'IMPORT_SHEET') {
    const up = await importSheet(f, ctx.user, r);
    if (!up) return { ...r, status: r.status === 'DONE' ? 'SKIPPED' : r.status };
    r.uploadId = up;
    const ind = await draftIndentFor(f.orderId, up, ctx.user);
    r.indentNo = ind.indentNo;
    r.steps.push(ind.note);
    if (order?.docketId) await bomCheckFor(order.docketId, f, ctx.user);
    return r;
  }

  // READ: the existing capture, once per file hash.
  let captureId = capture?.id ?? null;
  if (plan.read) {
    const x = capture
      ? { id: capture.id, ...(await readCaptureAgain(capture.id, ctx.user, { build: plan.build, allowAi: allowAi(ctx) })) }
      : await captureStoredFile({ orderId: f.orderId, documentId: f.documentId, fileName: f.fileName, s3Key: f.s3Key, mimeType: f.mimeType }, ctx.user, { build: plan.build, allowAi: allowAi(ctx) });
    r.aiCalls = x.aiCalls;
    spend(ctx, x.aiCalls);
    if (x.status === 'LATER') return { ...r, status: 'LATER', steps: [...r.steps, 'AI readings of this run used up – read on the next run'] };
    if (x.status === 'NO_FILE' || x.status === 'NOT_READABLE') return { ...r, status: 'SKIPPED', steps: [...r.steps, x.status === 'NO_FILE' ? 'stored file not found' : 'not a PDF / image'] };
    captureId = x.id;
    if (x.status === 'AI_FAILED') {
      const c = captureId ? await prisma.drawingCapture.findUnique({ where: { id: captureId }, select: { aiError: true } }) : null;
      return { ...r, captureId, status: 'PENDING_AI', steps: [...r.steps, (c?.aiError ?? PENDING_AI).slice(0, 400)] };
    }
    r.steps.push(`read${x.aiCalls ? '' : ' (cached reading – no new AI call)'} – capture #${captureId}`);
  } else if (plan.build && captureId && capture?.status === 'CAPTURED') {
    await autoBuildCapture(captureId, ctx.user);
  }
  r.captureId = captureId;
  if (captureId) await afterOrderCapture(captureId, plan, f, order?.docketId ?? null, ctx, r);
  return r;
}

/** After the reading: order DRAFT BOM + draft indent (when the plan says so), BOM check, sheet mapping, revision check. */
async function afterOrderCapture(captureId: number, plan: ArrivalPlan, f: OrderFile, docketId: number | null, ctx: ArrivalCtx, r: ArrivalResult) {
  const cap = await prisma.drawingCapture.findUnique({ where: { id: captureId } });
  if (!cap) return;
  if (plan.upload !== 'NONE') {
    if (cap.status === 'BOM_DRAFT' && cap.bom) {
      // Fresh look at the BOM (another file may have been read meanwhile): only no BOM / the earlier auto draft.
      const latest = await prisma.bomUpload.findFirst({ where: { orderId: f.orderId }, orderBy: { id: 'desc' }, select: { id: true, status: true, source: true } });
      const state = bomStateOf(latest);
      if (cap.bomUploadId && latest?.id === cap.bomUploadId) r.steps.push(`DRAFT BOM #${cap.bomUploadId} already made from this reading`);
      else if (state === 'NONE' || state === 'AUTO_DRAFT') {
        const up = await draftUploadFromCapture(cap, ctx.user);
        r.uploadId = up.id;
        r.steps.push(`DRAFT BOM #${up.id} (${up.rows} line(s), ${up.low} low-confidence – check against the drawing) – DRAFT until Satya validates it`);
        const ind = await draftIndentFor(f.orderId, up.id, ctx.user);
        r.indentNo = ind.indentNo;
        r.steps.push(ind.note);
      } else r.steps.push(`order BOM changed meanwhile (${state}) – kept; the drawing BOM waits on Drawings › capture`);
    } else r.steps.push(`no BOM from this reading${cap.aiError ? `: ${cap.aiError}` : ''}`);
  }
  if (docketId) await bomCheckFor(docketId, f, ctx.user);
  // Part-drawing mapping: approved sheets inside the PO documents linked to the BOM drawing nos. (rule step, then the
  // title-block reading once per file hash).
  if (await prisma.bomUpload.count({ where: { orderId: f.orderId } })) {
    try {
      const { aiMaxPerRun, linkSheetsForOrder } = await import('@/modules/drawingmap/server/titleLink');
      const m = await linkSheetsForOrder(f.orderId, null, { left: await aiMaxPerRun() });
      const n = m.ruleRelabelled + m.aiRelabelled + m.split;
      if (n) r.steps.push(`approved sheets linked: ${m.linked.join('; ').slice(0, 300)}`);
    } catch (e) {
      r.steps.push(`sheet mapping: ${msg(e)}`);
    }
  }
  if (plan.revisionCheck && f.drawingFile?.kind === 'APPROVED') {
    const { checkBomRevision } = await import('@/modules/orderMails/server/bomRevision');
    const x = await checkBomRevision(f.orderId, f.drawingFile.id, { orderDocumentId: f.documentId, fileHash: cap.fileSha256, ...(f.mail ?? {}) }, ctx.user).catch((e) => ({ status: 'FAILED', note: msg(e) }));
    r.steps.push(x ? `BOM revision check: ${x.status}${x.note ? ` – ${x.note}` : ''}` : 'BOM revision check: not needed (BOM confirmed after the drawing)');
  }
}

async function bomCheckFor(docketId: number, f: OrderFile, user: AuthUser) {
  const { requestBomCheck } = await import('@/modules/bomCheck/server/trigger');
  requestBomCheck({ docketId }, 'DRAWING_READ', `${f.fileName} read on arrival (${AUTO_READ_RULE})`, user);
}

/** Offer stage: the line has no BOM yet = the drawing BOM becomes its item BOM (DRAFT until confirmed on costing). */
async function afterItemCapture(c: { id: number; itemId: number | null; status: string; itemBomId: number | null; aiError: string | null }, ctx: ArrivalCtx, r: ArrivalResult) {
  if (!c.itemId) return;
  if (c.status !== 'BOM_DRAFT') {
    r.steps.push(c.status === 'AI_FAILED' ? `${PENDING_AI}` : `no BOM from this reading${c.aiError ? `: ${c.aiError}` : ''}`);
    if (c.status === 'AI_FAILED') r.status = 'PENDING_AI';
    return;
  }
  if (c.itemBomId) return void r.steps.push(`item BOM #${c.itemBomId} already made from this drawing`);
  if (await prisma.itemBom.count({ where: { itemId: c.itemId } })) return void r.steps.push('the line already has a BOM – kept; "Use this BOM" on the capture makes a new version');
  try {
    const { applyCaptureToItem } = await import('./service');
    const x = await applyCaptureToItem(c.id, ctx.user);
    r.steps.push(`item BOM #${x.itemBomId} made from the drawing (DRAFT – confirm on costing)`);
    const { requestBomCheck } = await import('@/modules/bomCheck/server/trigger');
    requestBomCheck({ itemId: c.itemId }, 'BOM_CREATED', `item BOM from drawing capture #${c.id} (${AUTO_READ_RULE})`, ctx.user);
  } catch (e) {
    r.steps.push(`item BOM not made: ${msg(e)}`);
  }
}

// ------------------------------------------------------------------ Approved Drawing Library sheet

async function libraryFile(
  f: { id: number; kind: string; drawingNo: string; revision: string; approvedDrawingId: number | null; fileName: string; s3Key: string; mimeType: string | null; createdAt: Date },
  ctx: ArrivalCtx,
  r: ArrivalResult,
): Promise<ArrivalResult> {
  if (readModeOf(f.fileName, f.mimeType) !== 'VISION') return { ...r, status: 'SKIPPED', steps: [...r.steps, 'not a PDF / image'] };
  const obj = await getObject(f.s3Key).catch(() => null);
  if (!obj) return { ...r, status: 'SKIPPED', steps: [...r.steps, 'stored file not found'] };
  const bytes = Buffer.from(obj.body);
  let reading: Awaited<ReturnType<typeof readFileOnce>>;
  try {
    reading = await readFileOnce({ id: null, fileName: f.fileName, mimeType: f.mimeType, s3Key: f.s3Key, bytes }, ctx.user, { allowAi: allowAi(ctx) });
  } catch (e) {
    return { ...r, status: 'PENDING_AI', steps: [...r.steps, `${PENDING_AI}: ${msg(e)}`] };
  }
  if (!reading) return { ...r, status: 'LATER', steps: [...r.steps, 'AI readings of this run used up – next run'] };
  r.aiCalls = reading.cached ? 0 : 1;
  spend(ctx, r.aiCalls);
  r.steps.push(`library sheet ${f.drawingNo} rev ${f.revision} read${reading.cached ? ' (cached)' : ''}`);
  if (f.kind !== 'APPROVED') return r;
  // Live orders whose ✓ Correct BOM (confirmed before this sheet) carries this drawing no.: BOM revision check (rule 232).
  const orders = await prisma.$queryRaw<{ id: number }[]>(sql`
    SELECT o.id FROM orders o JOIN LATERAL (SELECT u.status, u.confirmed_at FROM bom_uploads u WHERE u.order_id = o.id ORDER BY u.id DESC LIMIT 1) b ON TRUE
    WHERE o.cancel_status IS NULL AND b.status = 'CORRECT' AND (b.confirmed_at IS NULL OR b.confirmed_at < ${f.createdAt}) ORDER BY o.id`);
  const { orderBomDrawingNos } = await import('@/modules/drawingmap/server/titleRules');
  const { checkBomRevision } = await import('@/modules/orderMails/server/bomRevision');
  const key = drawingKey(f.drawingNo);
  for (const o of orders) {
    const nos = await orderBomDrawingNos(o.id).catch(() => [] as string[]);
    if (!nos.some((n) => drawingKey(n) === key)) continue;
    // The order's capture of this sheet (from the cached reading – no AI call) is what the revision check compares.
    const has = await prisma.drawingCapture.findFirst({ where: { orderId: o.id, fileSha256: reading.hash }, select: { id: true } });
    if (!has) await captureStoredFile({ orderId: o.id, documentId: null, fileName: f.fileName, s3Key: f.s3Key, mimeType: f.mimeType }, ctx.user, { build: false, allowAi: false, bytes });
    const x = await checkBomRevision(o.id, f.id, { approvedDrawingId: f.approvedDrawingId, fileHash: reading.hash }, ctx.user).catch((e) => ({ status: 'FAILED', note: msg(e) }));
    r.steps.push(`order #${o.id}: BOM revision check ${x?.status ?? 'not needed'}${x?.note ? ` – ${x.note}` : ''}`);
  }
  return r;
}

// ------------------------------------------------------------------ BOM sheet, draft BOM upload, draft indent

/** BOM spreadsheet read by its columns (auto-mapped, same as the PO intake job) = a new DRAFT BOM version. */
async function importSheet(f: OrderFile, user: AuthUser, r: ArrivalResult): Promise<number | null> {
  const obj = await getObject(f.s3Key).catch(() => null);
  if (!obj) {
    r.steps.push('stored file not found');
    return null;
  }
  const buf = Buffer.from(obj.body);
  try {
    const { importBom, previewBom } = await import('@/modules/bom/server/mutations');
    const preview = previewBom(buf);
    const x = await importBom(f.orderId, { name: f.fileName, type: f.mimeType ?? '', buffer: buf }, { sheet: preview.sheetName, headerRow: preview.headerRow, map: preview.map }, user);
    r.steps.push(`BOM sheet imported (columns auto-mapped): ${x.rows} row(s), ${x.flagged} flagged – DRAFT BOM #${x.uploadId}`);
    return x.uploadId;
  } catch (e) {
    r.status = 'FAILED';
    r.steps.push(`BOM sheet not imported automatically (${msg(e)}) – upload it on the BOM tab and map the columns`);
    return null;
  }
}

const r3 = (v: number) => Math.round(v * 1000 + 1e-6) / 1000;

/**
 * The order's DRAFT BOM upload from a capture's draft BOM (same pieces as "Release to production", but DRAFT and
 * without Satya's validation – source DRAWING_READ; ✓ Correct only by Satya / Office on the BOM tab). The AI confidence
 * of every line is kept on the piece (raw); a line under the confidence limit says "check against the drawing".
 */
export async function draftUploadFromCapture(cap: NonNullable<Awaited<ReturnType<typeof prisma.drawingCapture.findUnique>>>, user: AuthUser): Promise<{ id: number; rows: number; low: number }> {
  const orderId = cap.orderId!;
  const bom = cap.bom as unknown as DraftBom;
  const capture = (cap.capture as unknown as CaptureResult) ?? blankCapture();
  const dws = await prisma.generatedDrawing.findMany({ where: { captureId: cap.id, kind: 'PART', status: { not: 'SUPERSEDED' } }, select: { markNo: true, drawingNo: true } });
  const { afterOrderBomSaved, loadSaleItemRules } = await import('@/modules/bom/server/saleItems');
  const { recheckUpload } = await import('@/modules/bom/server/mutations');
  const saleRules = await loadSaleItemRules();
  const hdr = capture.header?.drawingNo;
  const clientDrawingNo = hdr?.value && (hdr.confidence ?? 0) >= LOW_CONFIDENCE ? String(hdr.value).trim().slice(0, 150) : null;
  let saleLines: SaleLine[] = [];
  const low = bom.lines.filter((l) => l.confidence < LOW_CONFIDENCE).length;
  // Rule 249 (Puja 13-12-2026): a second drawing of the order MERGES into the earlier auto draft – the earlier draft's
  // lines of marks this reading does not have are carried into the new version (never dropped).
  const prev = await prisma.bomUpload.findFirst({ where: { orderId }, orderBy: { id: 'desc' }, select: { id: true, source: true, status: true, columnMap: true } });
  const prevCap = (prev?.columnMap as Record<string, unknown> | null)?.captureId;
  const carry =
    prev && prev.source === DRAWING_READ_SOURCE && prev.status === 'DRAFT' && prevCap !== cap.id
      ? (await prisma.bomPiece.findMany({ where: { uploadId: prev.id }, orderBy: { rowNo: 'asc' } })).filter((p) => !bom.lines.some((l) => l.mark.toUpperCase() === String(p.markNo ?? '').toUpperCase()))
      : [];
  const up = await prisma.$transaction(
    async (tx) => {
      const u = await tx.bomUpload.create({
        data: {
          orderId,
          fileName: `Drawing read – ${cap.fileName}`.slice(0, 255),
          sheetName: null,
          columnMap: { source: DRAWING_READ_SOURCE, captureId: cap.id, rule: AUTO_READ_RULE } as Prisma.InputJsonValue,
          rowCount: bom.lines.length + carry.length,
          status: 'DRAFT',
          source: DRAWING_READ_SOURCE,
          uploadedById: user.id || null,
          uploadedByName: user.name,
        },
      });
      const tagged = tagSalePieces(
        bom.lines.map((l, i) => ({
          uploadId: u.id,
          orderId,
          rowNo: i + 1,
          markNo: l.mark,
          description: `${l.member} – ${l.item}`.slice(0, 300),
          section: l.section,
          sectionKey: l.category === 'BOUGHT_OUT' ? null : sectionKey(l.section),
          lengthMm: l.lengthMm,
          qtyPerSet: l.qtyPerSet,
          sets: bom.sets,
          totalQty: l.totalQty,
          kgPerM: l.kgPerM,
          unitWtKg: l.unitWtKg,
          totalWtKg: l.totalWtKg,
          raw: {
            Drawing: clientDrawingNo,
            partDrawingNo: dws.find((d) => d.markNo === l.mark.toUpperCase())?.drawingNo ?? null,
            source: `drawing read #${cap.id} (${AUTO_READ_RULE})`,
            basis: l.basis,
            confidence: r3(l.confidence),
            ...(l.confidence < LOW_CONFIDENCE ? { check: `AI confidence ${Math.round(l.confidence * 100)} % – check against the drawing` } : {}),
            ...(l.flags.length ? { flags: l.flags } : {}),
          } as Record<string, unknown>,
        })),
        saleRules,
      );
      saleLines = tagged.lines;
      await tx.bomPiece.createMany({ data: tagged.pieces.map((p) => ({ ...p, raw: p.raw as Prisma.InputJsonValue })) });
      if (carry.length)
        await tx.bomPiece.createMany({
          data: carry.map((p, i) => ({
            uploadId: u.id,
            orderId,
            rowNo: bom.lines.length + i + 1,
            markNo: p.markNo,
            description: p.description,
            section: p.section,
            sectionKey: p.sectionKey,
            lengthMm: p.lengthMm,
            qtyPerSet: p.qtyPerSet,
            sets: p.sets,
            totalQty: p.totalQty,
            kgPerM: p.kgPerM,
            unitWtKg: p.unitWtKg,
            totalWtKg: p.totalWtKg,
            raw: { ...((p.raw ?? {}) as Record<string, unknown>), mergedFrom: `BOM #${prev!.id} (earlier drawing)` } as Prisma.InputJsonValue,
          })),
        });
      // Rule 249: the holes / bends / welds the same AI read gave per mark -> drawing_features (job card route).
      const { saveCaptureFeatures } = await import('./captureFeatures');
      await saveCaptureFeatures(tx, { orderId, drawingNo: clientDrawingNo, lines: bom.lines, user: { id: user.id || null, name: user.name }, source: `drawing read #${cap.id} ${cap.fileName}`.slice(0, 120) });
      await afterBomRead(tx, u.id, user);
      await recheckUpload(tx, u.id);
      await tx.drawingCapture.update({ where: { id: cap.id }, data: { bomUploadId: u.id } });
      await tx.editLog.create({
        data: {
          tableName: 'bom_uploads',
          recordId: u.id,
          fieldName: 'ALL_FIELDS',
          oldValue: 'NONE (New Record)',
          newValue: JSON.stringify({ orderId, source: DRAWING_READ_SOURCE, captureId: cap.id, file: cap.fileName, lines: bom.lines.length, lowConfidence: low, totalWtKg: bom.totalWtKg, rule: AUTO_READ_RULE, status: 'DRAFT – until Satya validates' }),
          ...auditUser(user),
        },
      });
      return u;
    },
    { timeout: 60_000 },
  );
  void afterOrderBomSaved(up.id, orderId, saleLines, user.name);
  return { id: up.id, rows: bom.lines.length + carry.length, low };
}

/**
 * Draft indent of the order from its latest BOM through the existing generation (stock first; a DRAFT BOM = an indent
 * that is never issued). An issued indent is never touched; a hand-made draft is kept; the earlier auto draft is
 * replaced. Never throws: the reason it was not made is the note.
 */
export async function draftIndentFor(orderId: number, uploadId: number, user: AuthUser): Promise<{ indentNo: string | null; note: string }> {
  const latest = await prisma.bomUpload.findFirst({ where: { orderId }, orderBy: { id: 'desc' }, select: { id: true, status: true } });
  if (!latest || latest.id !== uploadId) return { indentNo: null, note: 'draft indent: the BOM changed meanwhile – not made from an older BOM' };
  const [issued, draft] = await Promise.all([
    prisma.rmIndent.findFirst({ where: { orderId, kind: 'PRIMARY', status: 'ISSUED' }, select: { indentNo: true } }),
    prisma.rmIndent.findFirst({ where: { orderId, kind: 'PRIMARY', status: 'DRAFT' }, orderBy: { id: 'desc' }, select: { id: true, indentNo: true, bomUploadId: true, settings: true } }),
  ]);
  const step = indentStep({ issuedPrimary: issued?.indentNo ?? null, draftPrimary: draft ? { indentNo: draft.indentNo, bomUploadId: draft.bomUploadId, auto: isAutoReadIndent(draft.settings) } : null, uploadId });
  if (step.action === 'SKIP') return { indentNo: null, note: `draft indent: ${step.why}` };
  try {
    const { generateIndentStockFirst } = await import('@/modules/rm/server/stockFirst');
    // A DRAFT BOM: the draft is planned on it (flagged from the BOM, note in its remarks – never issued; made again from
    // the BOM once it is ✓ Correct, src/modules/rm/server/draftBomIndent.ts).
    const x = await generateIndentStockFirst(orderId, 'MIXED', `Draft from the BOM read on arrival (${AUTO_READ_RULE}).`, user, { draftBom: latest.status !== 'CORRECT', autoRead: true });
    if (!x.indent) return { indentNo: null, note: `draft indent: ${x.message}` };
    if (step.action === 'REPLACE' && draft) {
      const { cancelReplacedDrafts } = await import('@/modules/rm/server/draftBomIndent');
      await cancelReplacedDrafts([draft], x.indent.indentNo, `BOM read again (${AUTO_READ_RULE})`, user);
    }
    return { indentNo: x.indent.indentNo, note: `${x.message}${step.action === 'REPLACE' && draft ? ` Earlier auto draft ${draft.indentNo} cancelled.` : ''}` };
  } catch (e) {
    return { indentNo: null, note: `draft indent not made: ${msg(e)}` };
  }
}

// ------------------------------------------------------------------ catch-up job 'drawing-read-catchup'

/**
 * Files not read yet (stored since CATCHUP_FROM, AI was down, an arrival that never ran) and captures whose AI failed:
 * read again, capped by exec_settings DRAWING_READ_CATCHUP_MAX new AI readings per run (cached readings are free; at
 * least 1 – never off). Oldest first, so the newest drawing of an order is read last.
 */
export async function runDrawingReadCatchup(opts: { user?: AuthUser } = {}) {
  const { execSettings } = await import('@/modules/orderExec/server/common');
  const max = Math.max(1, Math.round(numSetting(await execSettings(), 'DRAWING_READ_CATCHUP_MAX') || CATCHUP_AI_DEFAULT));
  const ctx: ArrivalCtx = { user: opts.user ?? READ_USER, aiBudget: { left: max } };
  const from = new Date(`${CATCHUP_FROM}T00:00:00+05:30`);
  const retryBefore = new Date(Date.now() - 2 * 3600_000);
  const results: ArrivalResult[] = [];
  const run = async (e: ArrivalEvent) => {
    const x = await processArrival(e, ctx);
    if (x.status !== 'SKIPPED' || x.steps.length) results.push(x);
  };
  // 1. Captures stored but not read / AI failed (orders live, offer-stage items), not tried in the last 2 h.
  const caps = await prisma.drawingCapture.findMany({
    where: { status: { in: ['UPLOADED', 'AI_FAILED'] }, s3Key: { not: null }, supersededById: null, updatedAt: { lt: retryBefore }, createdAt: { gte: from } },
    orderBy: { id: 'asc' },
    take: 50,
    select: { id: true, orderId: true, itemId: true, documentId: true, status: true },
  });
  for (const c of caps) {
    if (c.orderId) {
      if (c.documentId) await run({ kind: 'ORDER_DOCUMENT', documentId: c.documentId, why: `catch-up: capture #${c.id} ${c.status}` });
      else await run({ kind: 'CAPTURE', captureId: c.id, why: `catch-up: capture #${c.id} ${c.status}`, retry: true });
    } else if (c.itemId && ctx.aiBudget!.left > 0) {
      const x = await readCaptureAgain(c.id, ctx.user, { build: true, allowAi: true }).catch(() => ({ status: 'FAILED', aiCalls: 0 }));
      spend(ctx, x.aiCalls);
      if (x.status === 'BOM_DRAFT') await run({ kind: 'CAPTURE', captureId: c.id, why: `catch-up: offer-stage capture #${c.id} read` });
    }
  }
  // 2. Order documents (drawing / GTP / BOM) of live orders stored since CATCHUP_FROM and never read.
  const docs = await prisma.$queryRaw<{ id: number }[]>(sql`
    SELECT d.id FROM order_documents d JOIN orders o ON o.id = d.order_id
    WHERE o.cancel_status IS NULL AND d.s3_key IS NOT NULL AND upper(d.kind) IN ('DRAWING', 'GTP', 'BOM', 'APPROVED_DRAWING') AND d.created_at >= ${from}
      AND NOT EXISTS (SELECT 1 FROM drawing_captures c WHERE c.document_id = d.id)
      AND NOT EXISTS (SELECT 1 FROM bom_uploads u WHERE u.order_id = d.order_id AND u.file_name = d.file_name)
      AND NOT EXISTS (SELECT 1 FROM "edit-logs" l WHERE l.table_name = 'order_documents' AND l.record_id = d.id AND l.field_name = ${READ_LOG_FIELD} AND (l.new_value LIKE 'DONE%' OR l.new_value LIKE 'SKIPPED%'))
    ORDER BY d.id LIMIT 100`);
  for (const d of docs) await run({ kind: 'ORDER_DOCUMENT', documentId: d.id, why: 'catch-up: stored, not read yet' });
  // 3. Approved drawings / GTP uploaded directly (order or library) since CATCHUP_FROM and never read.
  const files = await prisma.$queryRaw<{ id: number }[]>(sql`
    SELECT f.id FROM drawing_files f LEFT JOIN orders o ON o.id = f.order_id
    WHERE f.kind IN ('APPROVED', 'APPROVED_TO_CONFIRM', 'GTP') AND f.source <> 'GENERATED' AND f.order_document_id IS NULL AND f.status = 'CURRENT' AND f.created_at >= ${from}
      AND (f.order_id IS NULL OR o.cancel_status IS NULL)
      AND NOT EXISTS (SELECT 1 FROM drawing_captures c WHERE c.s3_key = f.s3_key AND (f.order_id IS NULL OR c.order_id = f.order_id))
      AND NOT EXISTS (SELECT 1 FROM "edit-logs" l WHERE l.table_name = 'drawing_files' AND l.record_id = f.id AND l.field_name = ${READ_LOG_FIELD} AND (l.new_value LIKE 'DONE%' OR l.new_value LIKE 'SKIPPED%'))
    ORDER BY f.id LIMIT 100`);
  for (const f of files) await run({ kind: 'DRAWING_FILE', drawingFileId: f.id, why: 'catch-up: uploaded, not read yet' });
  // 4. Dockets whose attachments could not be read (AI down) – read again.
  const dockets = await prisma.$queryRaw<{ id: number }[]>(sql`
    SELECT DISTINCT ON (l.record_id) l.record_id AS id FROM "edit-logs" l
    WHERE l.table_name = 'docket-party-name' AND l.field_name = ${READ_LOG_FIELD} AND l.created_at >= ${from}
    ORDER BY l.record_id, l.id DESC`).catch(() => [] as { id: number }[]);
  for (const d of dockets) {
    const last = await prisma.editLog.findFirst({ where: { tableName: 'docket-party-name', recordId: d.id, fieldName: READ_LOG_FIELD }, orderBy: { id: 'desc' }, select: { newValue: true } });
    if (last?.newValue?.startsWith('PENDING_AI') || last?.newValue?.startsWith('LATER')) await run({ kind: 'DOCKET', docketId: d.id, why: 'catch-up: attachments not read (AI was down)' });
  }
  const count = (s: ArrivalStatus) => results.filter((x) => x.status === s).length;
  return {
    aiCap: max,
    aiUsed: max - ctx.aiBudget!.left,
    done: count('DONE'),
    pendingAi: count('PENDING_AI'),
    later: count('LATER'),
    failed: count('FAILED'),
    results: results.slice(0, 60).map((x) => ({ key: x.key, order: x.orderId, file: x.file, status: x.status, steps: x.steps.join(' · ').slice(0, 400) })),
  };
}

/** Is this capture's file still to be read (for reports)? */
export const captureNeedsReading = (status: string | null | undefined) => needsReading(status);
