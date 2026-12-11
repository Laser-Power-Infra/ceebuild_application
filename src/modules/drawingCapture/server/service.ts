import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { archiveFile, getObject } from '@/lib/s3';
import { geminiConfigured, geminiJson, geminiMimeOf, N8N_MAX_INLINE_BYTES } from '@/lib/gemini';
import { claudeConfigured, claudeJson, claudeRunSettings, CLAUDE_MAX_FILE_BYTES, CLAUDE_MAX_PAGES } from '@/lib/ai/claudeRead';
import { RunBudget } from '@/lib/ai/runBudget';
import { splitPdf } from '@/lib/ai/pdfSplit';
import { sectionKey } from '@/lib/bom/parse';
import { blankCapture, CAPTURE_PROMPT, CAPTURE_SCHEMA, isDtrFencing, mergeCaptures, normaliseCapture, takeoffBom } from '@/lib/drawingCapture/capture';
import { DTR_PARAMS, dtrFencingBom, dtrParamsFromCapture, dtrSectionsFromGtp, MissingParamError, type DtrParams } from '@/lib/drawingCapture/dtrFencing';
import { HEADER_FIELDS, LOW_CONFIDENCE, type Captured, type CaptureResult, type DraftBom } from '@/lib/drawingCapture/types';
import { assemblyDrawingNo, buildAssemblyModel, buildPartModels, partDrawingNo, renderGeneratedDrawingPdf, type AssemblyDrawingModel, type DrawingContext, type PartDrawingModel } from '@/lib/fabdrawing/partAssembly';
import { recheckUpload } from '@/modules/bom/server/mutations';
import { afterBomRead } from '@/lib/bom/scopeDb';
import { tagSalePieces } from '@/lib/bom/saleItems';
import { createBomFromLines } from '@/modules/costing/server/itemBom';
import { normalizeDocketNo } from '@/lib/dockets';
import { audit } from '@/modules/rm/server/common';
import type { CaptureList, CaptureView, GeneratedDrawingView } from '../types';
import { cachedReading, sha256, storeReading } from '@/modules/bomCheck/server/extract';
import { requestBomCheck } from '@/modules/bomCheck/server/trigger';
import { orderClientLabel } from '@/lib/orders/clientRef';
import { stageInfoFor, withStageInfo } from '@/modules/production/server/markRoutes';
import { PENDING_AI } from '@/lib/drawingCapture/autoRead';
import { readOnArrival } from './autoReadHook';

// Drawing / GTP -> BOM auto-capture and auto production drawings (Puja 28-11-2026, messages 10-11).
// Flow: upload (linked under PO documents) -> AI capture (Gemini; or dimensions entered by hand when
// AI is not available) -> DRAFT BOM (parametric template or AI take-off) -> part + assembly
// drawings -> validated by production (Satya) -> released (BOM upload of the order: indent,
// cutting plan, job cards). Every change is in the audit log.
// Offer stage (Puja 30-11, P2): the same capture runs against a docket item (itemId instead of
// orderId) on the drawing / GTP that came with the enquiry: one AI reading per uploaded file, the
// DRAFT BOM becomes the item BOM the price is based on, plus the item assembly drawing.

/** The order (after PO) or the docket item (offer stage) a capture belongs to. */
export type CaptureTarget = { orderId: number; itemId?: undefined } | { itemId: number; orderId?: undefined };

/** Upload limit = server action body limit (25 MB); large PDFs are read in page parts. */
const MAX_BYTES = 24 * 1024 * 1024;
const COMPANY = 'Ceebuild Company Pvt. Ltd.';
type Row = NonNullable<Awaited<ReturnType<typeof prisma.drawingCapture.findUnique>>>;

const json = (v: unknown) => v as Prisma.InputJsonValue;
const todayIst = () => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date()).replace(/\//g, '-');

function view(r: Row, drawings: GeneratedDrawingView[]): CaptureView {
  return {
    id: r.id,
    orderId: r.orderId,
    itemId: r.itemId,
    itemBomId: r.itemBomId,
    fileName: r.fileName,
    documentId: r.documentId,
    status: r.status as CaptureView['status'],
    template: (r.template as CaptureView['template']) ?? null,
    aiModel: r.aiModel,
    aiError: r.aiError,
    capture: (r.capture as unknown as CaptureResult) ?? blankCapture(),
    params: (r.params as unknown as Record<string, Captured<number>>) ?? {},
    sets: r.sets,
    bom: (r.bom as unknown as DraftBom) ?? null,
    rev: r.rev,
    validatedBy: r.validatedByName,
    validatedAt: r.validatedAt?.toISOString() ?? null,
    validateRemarks: r.validateRemarks,
    releasedBy: r.releasedByName,
    releasedAt: r.releasedAt?.toISOString() ?? null,
    bomUploadId: r.bomUploadId,
    createdBy: r.createdByName,
    createdAt: r.createdAt.toISOString(),
    drawings,
  };
}

export async function listCaptures(target: CaptureTarget): Promise<CaptureList> {
  const rows = await prisma.drawingCapture.findMany({ where: target.itemId ? { itemId: target.itemId } : { orderId: target.orderId }, orderBy: { id: 'desc' } });
  const dw = rows.length ? await prisma.generatedDrawing.findMany({ where: { captureId: { in: rows.map((r) => r.id) } }, orderBy: [{ kind: 'asc' }, { id: 'asc' }] }) : [];
  return {
    orderSets: null,
    aiConfigured: claudeConfigured() || geminiConfigured(),
    captures: rows.map((r) =>
      view(
        r,
        dw.filter((d) => d.captureId === r.id).map((d) => ({ id: d.id, kind: d.kind as 'PART' | 'ASSEMBLY', markNo: d.markNo, drawingNo: d.drawingNo, rev: d.rev, status: d.status, createdAt: d.createdAt.toISOString() })),
      ),
    ),
  };
}

async function load(id: number) {
  const r = await prisma.drawingCapture.findUnique({ where: { id } });
  if (!r) throw new UserError('Drawing capture not found.');
  return r;
}

/** Readable reason when Gemini cannot read the drawing; the dimensions are then entered by hand. */
export function aiFailureMessage(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e);
  const runCap = /per-run limit|per-run cost limit/i.test(msg);
  const cap = !runCap && /spend|quota|RESOURCE_EXHAUSTED|billing|exceeded|cap\b|429/i.test(msg);
  return `${runCap ? msg.replace(/\.$/, '') : cap ? 'AI reading is not available now: the monthly AI spending cap has been reached' : `AI reading failed: ${msg}`}. Enter / confirm the drawing details and dimensions below – the parametric BOM works without AI.`;
}

/**
 * Read the drawing / GTP: Claude when CLAUDE_API_KEY is set (user 11-12-2026), else Gemini. A large PDF is
 * read in page parts (never refused for size) and the parts are merged. The whole run (all parts) stays
 * under the per-run cap (AI guard setting ai_run_max_usd, default USD 1) – see src/lib/ai/runBudget.ts.
 */
async function readDrawing(r: { id: number | null; fileName: string }, bytes: Buffer, mime: string, user: AuthUser): Promise<{ capture: CaptureResult; model: string; note: string | null }> {
  if (claudeConfigured()) {
    const st = await claudeRunSettings();
    const budget = new RunBudget(st.capUsd);
    const chunks = mime === 'application/pdf' ? await splitPdf(bytes, CLAUDE_MAX_FILE_BYTES, CLAUDE_MAX_PAGES) : [{ data: bytes, firstPage: 1, pages: 1 }];
    const parts: { capture: CaptureResult; firstPage: number }[] = [];
    let model = st.model;
    for (const c of chunks) {
      const res = await claudeJson<unknown>({
        files: [{ mimeType: mime, data: c.data, name: r.fileName }],
        system: 'You read approved steel-structure drawings and GTPs for a fabrication shop (Ceebuild). Answer with ONE JSON object only, no other text. Never invent a value that is not on the drawing.',
        prompt: `${CAPTURE_PROMPT}${chunks.length > 1 ? `\n\nThis is pages ${c.firstPage}-${c.firstPage + c.pages - 1} of a ${chunks.at(-1)!.firstPage + chunks.at(-1)!.pages - 1}-page document: give page numbers counted within THIS part (1 = page ${c.firstPage}).` : ''}\n\nAnswer with one JSON object following this schema (OpenAPI style; "nullable" fields may be null):\n${JSON.stringify(CAPTURE_SCHEMA)}`,
        budget,
        model: st.model,
        purpose: 'drawing_capture',
        refTable: 'drawing_captures',
        refId: r.id ?? undefined,
        userName: user.name,
      });
      model = res.model;
      parts.push({ capture: normaliseCapture(res.data), firstPage: c.firstPage });
    }
    return { capture: mergeCaptures(parts), model: `${model}${chunks.length > 1 ? ` (${chunks.length} parts)` : ''}`, note: budget.summary() };
  }
  // Gemini (no Claude key): parts small enough for the Gemini / n8n inline limit.
  const chunks = mime === 'application/pdf' ? await splitPdf(bytes, N8N_MAX_INLINE_BYTES, 100) : [{ data: bytes, firstPage: 1, pages: 1 }];
  const parts: { capture: CaptureResult; firstPage: number }[] = [];
  let model = 'gemini';
  for (const c of chunks) {
    const res = await geminiJson<unknown>({ files: [{ mimeType: mime, data: c.data, name: r.fileName }], prompt: CAPTURE_PROMPT, schema: CAPTURE_SCHEMA, timeoutMs: 240_000, thinkingBudget: 2048, purpose: 'drawing_capture' });
    model = res.model;
    parts.push({ capture: normaliseCapture(res.data), firstPage: c.firstPage });
  }
  return { capture: mergeCaptures(parts), model, note: null };
}

/**
 * The reading of a stored file (Puja 01-12: the same file is never read twice): the cached reading of its hash, else ONE
 * AI read, stored under the hash. `allowAi: false` = null on a cache miss (catch-up / maintenance runs past their cap).
 */
export async function readFileOnce(
  f: { id: number | null; fileName: string; mimeType: string | null; s3Key: string | null; bytes: Buffer },
  user: AuthUser,
  opts: { allowAi?: boolean } = {},
): Promise<{ hash: string; capture: CaptureResult; model: string; cached: boolean } | null> {
  const mime = f.mimeType || geminiMimeOf(f.fileName) || 'application/pdf';
  const hash = sha256(f.bytes);
  const hit = await cachedReading(hash);
  if (hit) return { hash, capture: hit.capture, model: `${hit.model ?? 'AI'} (cached)`, cached: true };
  if (opts.allowAi === false) return null;
  const res = await readDrawing({ id: f.id, fileName: f.fileName }, f.bytes, mime, user);
  if (res.note && f.id) await audit(prisma, user, 'drawing_captures', f.id, 'AI_RUN_COST', null, res.note);
  await storeReading(hash, { name: f.fileName, mimeType: mime, s3Key: f.s3Key }, res.model, res.capture, user.name);
  return { hash, capture: res.capture, model: res.model, cached: false };
}

/** Reading failed on arrival (rule 242): "Pending – AI unavailable", read again by the catch-up job. */
const autoAiError = (e: unknown) => `${PENDING_AI} – read again automatically (job drawing-read-catchup). ${aiFailureMessage(e)}`;

async function runAi(r: Row, bytes: Buffer, user: AuthUser, opts: { auto?: boolean } = {}) {
  try {
    const { capture, model, hash } = (await readFileOnce({ id: r.id, fileName: r.fileName, mimeType: r.mimeType, s3Key: r.s3Key, bytes }, user))!;
    await prisma.drawingCapture.update({ where: { id: r.id }, data: { fileSha256: hash } });
    const template = isDtrFencing(capture) ? 'DTR_FENCING' : 'AI_TAKEOFF';
    const params = template === 'DTR_FENCING' ? dtrParamsFromCapture(capture.dimensions) : {};
    await prisma.drawingCapture.update({ where: { id: r.id }, data: { status: 'CAPTURED', aiModel: model, aiError: null, capture: json(capture), template, params: json(params) } });
    await audit(prisma, user, 'drawing_captures', r.id, 'AI_CAPTURE', null, { model, template, dims: capture.dimensions.length, members: capture.members.length, low: capture.dimensions.filter((d) => d.confidence < LOW_CONFIDENCE).length });
  } catch (e) {
    const aiError = opts.auto ? autoAiError(e) : aiFailureMessage(e);
    await prisma.drawingCapture.update({ where: { id: r.id }, data: { status: 'AI_FAILED', aiError, capture: r.capture ?? json(blankCapture()), template: r.template ?? 'DTR_FENCING' } });
    await audit(prisma, user, 'drawing_captures', r.id, 'AI_CAPTURE_FAILED', null, aiError);
  }
}

/**
 * User 11-12-2026 ("when any drawing is uploaded why is the BOM not created"): right after the reading,
 * the DRAFT BOM and the part + assembly drawings are made without a click. They stay DRAFT until
 * production (Satya) validates. No. of sets: the capture's value, else the PO when it has exactly one
 * line in sets / nos; otherwise it is never guessed – the panel says what to enter.
 */
async function autoBuild(id: number, user: AuthUser): Promise<void> {
  const r = await load(id);
  if (r.status !== 'CAPTURED') return;
  const note = async (msg: string) => {
    await prisma.drawingCapture.update({ where: { id }, data: { aiError: msg } });
    await audit(prisma, user, 'drawing_captures', id, 'AUTO_BOM_NOT_MADE', null, msg);
  };
  if (!r.sets && r.orderId) {
    const lines = await prisma.orderPoLine.findMany({ where: { orderId: r.orderId }, select: { unit: true, qty: true } });
    const one = lines.length === 1 && /^(SETS?|NOS?|NO\.?|EACH|EA|PCS?|STRUCTURES?)$/i.test((lines[0].unit ?? '').trim()) && Number(lines[0].qty) > 0 ? Math.round(Number(lines[0].qty)) : null;
    if (!one) return note('Drawing read. No. of sets is not clear from the PO (more than one PO line or not in sets / nos): enter the no. of sets below, then Generate BOM – the part and assembly drawings follow.');
    await prisma.drawingCapture.update({ where: { id }, data: { sets: one } });
    await audit(prisma, user, 'drawing_captures', id, 'sets', null, { sets: one, source: 'PO (one line in sets / nos)' });
  }
  try {
    await generateBom(id, user);
    await generateDrawings(id, user);
    await audit(prisma, user, 'drawing_captures', id, 'AUTO_BOM_AND_DRAWINGS', null, 'BOM + part / assembly drawings made automatically after upload (DRAFT – to validate)');
  } catch (e) {
    await note(`Drawing read, but the BOM / drawings were not made automatically: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/**
 * Upload an approved drawing / GTP against the order (PO documents) or, at the offer stage, against a
 * docket item (the drawing / GTP attached to the enquiry), and try the AI reading (one call per file).
 */
export async function uploadDrawing(target: CaptureTarget, file: { name: string; type: string; buffer: Buffer }, user: AuthUser) {
  if (target.itemId) return uploadItemDrawing(target.itemId, file, user);
  const orderId = target.orderId!;
  const order = await prisma.order.findUnique({ where: { id: orderId }, select: { id: true } });
  if (!order) throw new UserError('Order not found.');
  const mime = geminiMimeOf(file.name);
  if (!mime) throw new UserError('Upload the drawing / GTP as a PDF or an image (PNG / JPG).');
  if (file.buffer.length === 0) throw new UserError('The file is empty.');
  if (file.buffer.length > MAX_BYTES) throw new UserError(`The file is ${(file.buffer.length / 1048576).toFixed(1)} MB; the limit is 24 MB (scan at 150-200 dpi).`);
  const s3Key = await archiveFile(`drawings/order-${orderId}`, file.name, file.buffer, mime);
  const prev = await prisma.drawingCapture.findFirst({ where: { orderId }, orderBy: { rev: 'desc' }, select: { rev: true } });
  const r = await prisma.$transaction(async (tx) => {
    // The drawing / GTP is part of the PO documents.
    const doc = await tx.orderDocument.create({ data: { orderId, kind: 'DRAWING', fileName: file.name.slice(0, 255), s3Key, mimeType: mime, sizeBytes: file.buffer.length, source: 'UPLOAD', uploadedByName: user.name } });
    const c = await tx.drawingCapture.create({
      data: { orderId, documentId: doc.id, fileName: file.name.slice(0, 255), s3Key, mimeType: mime, rev: prev ? prev.rev + 1 : 0, capture: json(blankCapture()), params: json({}), createdById: user.id, createdByName: user.name },
    });
    await audit(tx, user, 'drawing_captures', c.id, 'ALL_FIELDS', 'NONE (New Record)', { orderId, fileName: file.name, documentId: doc.id, rev: c.rev });
    return c;
  });
  await runAi(r, file.buffer, user);
  await autoBuild(r.id, user);
  // Rule 242: the rest after the response – order DRAFT BOM + draft indent, BOM check, mapping / revision check.
  readOnArrival({ kind: 'CAPTURE', captureId: r.id, why: `drawing ${file.name} uploaded on Drawings › capture by ${user.name}` });
  return { id: r.id };
}

/**
 * Rule 242 (Puja 11-12-2026): a drawing / GTP already stored on the order (order document, approved drawing file) read
 * without a new upload – capture row on the stored file, reading once per file hash (`allowAi: false` = nothing made on a
 * cache miss), then the draft BOM + part / assembly drawings when `build` (existing autoBuild). Never throws for the AI:
 * a failed reading is AI_FAILED "Pending – AI unavailable" and read again by the catch-up job.
 */
export async function captureStoredFile(
  f: { orderId: number; documentId: number | null; fileName: string; s3Key: string; mimeType: string | null },
  user: AuthUser,
  opts: { build: boolean; allowAi?: boolean; bytes?: Buffer },
): Promise<{ id: number | null; status: string; aiError: string | null; cached: boolean; aiCalls: number }> {
  const bytes = opts.bytes ?? (await getObject(f.s3Key).then((o) => (o ? Buffer.from(o.body) : null)));
  if (!bytes?.length) return { id: null, status: 'NO_FILE', aiError: 'stored file not found', cached: false, aiCalls: 0 };
  const mime = f.mimeType || geminiMimeOf(f.fileName);
  if (!mime) return { id: null, status: 'NOT_READABLE', aiError: 'not a PDF / image', cached: false, aiCalls: 0 };
  const cached = !!(await cachedReading(sha256(bytes)));
  if (!cached && opts.allowAi === false) return { id: null, status: 'LATER', aiError: null, cached: false, aiCalls: 0 };
  const prev = await prisma.drawingCapture.findFirst({ where: { orderId: f.orderId }, orderBy: { rev: 'desc' }, select: { rev: true } });
  const r = await prisma.$transaction(async (tx) => {
    const c = await tx.drawingCapture.create({
      data: { orderId: f.orderId, documentId: f.documentId, fileName: f.fileName.slice(0, 255), s3Key: f.s3Key, mimeType: mime, rev: prev ? prev.rev + 1 : 0, capture: json(blankCapture()), params: json({}), createdById: user.id || null, createdByName: user.name },
    });
    await audit(tx, user, 'drawing_captures', c.id, 'ALL_FIELDS', 'NONE (New Record)', { orderId: f.orderId, fileName: f.fileName, documentId: f.documentId, rev: c.rev, rule: 'read on arrival (rule 242)', stored: f.s3Key });
    return c;
  });
  await runAi(r, bytes, user, { auto: true });
  if (opts.build) await autoBuild(r.id, user);
  const after = await prisma.drawingCapture.findUnique({ where: { id: r.id }, select: { status: true, aiError: true } });
  return { id: r.id, status: after?.status ?? 'UPLOADED', aiError: after?.aiError ?? null, cached, aiCalls: cached ? 0 : 1 };
}

/** Rule 242: draft BOM + part / assembly drawings of a capture already read (existing autoBuild; never throws). */
export const autoBuildCapture = (id: number, user: AuthUser) => autoBuild(id, user);

/** Rule 242 catch-up: a capture never read / whose AI failed, read again from its stored file (cached hash = no AI call). */
export async function readCaptureAgain(id: number, user: AuthUser, opts: { build: boolean; allowAi?: boolean }): Promise<{ status: string; aiCalls: number }> {
  const r = await load(id);
  if (!['UPLOADED', 'AI_FAILED'].includes(r.status) || !r.s3Key) return { status: r.status, aiCalls: 0 };
  const obj = await getObject(r.s3Key).catch(() => null);
  if (!obj) return { status: 'NO_FILE', aiCalls: 0 };
  const bytes = Buffer.from(obj.body);
  const cached = !!(await cachedReading(sha256(bytes)));
  if (!cached && opts.allowAi === false) return { status: 'LATER', aiCalls: 0 };
  await runAi(r, bytes, user, { auto: true });
  if (opts.build) await autoBuild(id, user);
  const after = await prisma.drawingCapture.findUnique({ where: { id }, select: { status: true } });
  return { status: after?.status ?? r.status, aiCalls: cached ? 0 : 1 };
}

function checkFile(file: { name: string; buffer: Buffer }) {
  const mime = geminiMimeOf(file.name);
  if (!mime) throw new UserError('Upload the drawing / GTP as a PDF or an image (PNG / JPG).');
  if (file.buffer.length === 0) throw new UserError('The file is empty.');
  if (file.buffer.length > MAX_BYTES) throw new UserError(`The file is ${(file.buffer.length / 1048576).toFixed(1)} MB; the limit is 24 MB (scan at 150-200 dpi).`);
  return mime;
}

/** Offer stage: the enquiry drawing / GTP of a docket item. One set = the item's assembly. */
async function uploadItemDrawing(itemId: number, file: { name: string; type: string; buffer: Buffer }, user: AuthUser) {
  const item = await prisma.itemTable.findUnique({ where: { id: itemId }, select: { id: true } });
  if (!item) throw new UserError('Docket item not found.');
  const mime = checkFile(file);
  const s3Key = await archiveFile(`drawings/item-${itemId}`, file.name, file.buffer, mime);
  const prev = await prisma.drawingCapture.findFirst({ where: { itemId }, orderBy: { rev: 'desc' }, select: { rev: true } });
  const r = await prisma.$transaction(async (tx) => {
    const c = await tx.drawingCapture.create({
      data: { itemId, fileName: file.name.slice(0, 255), s3Key, mimeType: mime, rev: prev ? prev.rev + 1 : 0, sets: 1, capture: json(blankCapture()), params: json({}), createdById: user.id, createdByName: user.name },
    });
    // Older drawings of the item are superseded by the new one.
    await tx.drawingCapture.updateMany({ where: { itemId, id: { not: c.id }, status: { not: 'SUPERSEDED' } }, data: { status: 'SUPERSEDED', supersededById: c.id } });
    await audit(tx, user, 'drawing_captures', c.id, 'ALL_FIELDS', 'NONE (New Record)', { itemId, fileName: file.name, rev: c.rev, stage: 'OFFER' });
    return c;
  });
  await runAi(r, file.buffer, user);
  await autoBuild(r.id, user);
  requestBomCheck({ itemId }, 'DRAWING_UPLOADED', `enquiry drawing ${file.name} uploaded (capture #${r.id})`, user);
  // Rule 242: a line without a BOM gets the drawing BOM as its item BOM (DRAFT until confirmed on the costing page).
  readOnArrival({ kind: 'CAPTURE', captureId: r.id, why: `enquiry drawing ${file.name} uploaded by ${user.name}` });
  return { id: r.id };
}

/**
 * Offer stage: the DRAFT BOM of a docket-item capture becomes the item BOM the price is based on
 * (a new item BOM version, source ENQUIRY_DRAWING, DRAFT until confirmed on the costing page).
 */
export async function applyCaptureToItem(id: number, user: AuthUser) {
  const r = await load(id);
  if (!r.itemId) throw new UserError('This drawing is for an order; its BOM is released to production instead.');
  if (r.status === 'SUPERSEDED') throw new UserError('This capture is superseded by a newer drawing revision.');
  const bom = r.bom as unknown as DraftBom | null;
  if (!bom || !bom.lines.length) throw new UserError('Generate the BOM first.');
  const cap = (r.capture as unknown as CaptureResult) ?? blankCapture();
  const drawingRef = [cap.header.drawingNo.value, cap.header.revision.value ? `rev ${cap.header.revision.value}` : null].filter(Boolean).join(' ') || r.fileName;
  const lines = bom.lines.map((l) => ({
    markNo: l.mark,
    description: `${l.member} – ${l.item}`.slice(0, 300),
    section: l.section,
    lengthMm: l.lengthMm,
    qtyPerSet: l.qtyPerSet,
    kgPerM: l.kgPerM,
    unitWtKg: l.category === 'BOUGHT_OUT' ? l.unitWtKg : null,
    category: l.category,
  }));
  const made = await createBomFromLines(
    r.itemId,
    {
      source: 'ENQUIRY_DRAWING',
      lines,
      fileName: r.fileName,
      s3Key: r.s3Key,
      drawingRef: drawingRef.slice(0, 200),
      note: `From drawing capture #${id} (${bom.template === 'DTR_FENCING' ? 'DTR fencing template' : 'AI take-off'}, ${bom.wtPerSetKg ?? '?'} kg / set)${bom.openPoints.length ? ` – open points: ${bom.openPoints.join('; ')}` : ''}`,
      structureType: cap.header.title.value || null,
    },
    user,
  );
  await prisma.$transaction(async (tx) => {
    await tx.drawingCapture.update({ where: { id }, data: { itemBomId: made.id } });
    await audit(tx, user, 'drawing_captures', id, 'item_bom_id', r.itemBomId, { itemBomId: made.id, lines: lines.length, wtPerSetKg: bom.wtPerSetKg });
  });
  return { itemBomId: made.id };
}

/** Read the stored drawing again with AI (e.g. once Gemini is available again). */
export async function rerunCapture(id: number, user: AuthUser) {
  const r = await load(id);
  if (['RELEASED', 'SUPERSEDED'].includes(r.status)) throw new UserError(`This capture is ${r.status.toLowerCase()}.`);
  if (!r.s3Key) throw new UserError('The file was not stored (file storage not configured): upload it again.');
  const obj = await getObject(r.s3Key);
  if (!obj) throw new UserError('Stored file not found: upload it again.');
  await runAi(r, Buffer.from(obj.body), user);
  await autoBuild(id, user);
  if (r.itemId) requestBomCheck({ itemId: r.itemId }, 'DRAWING_READ_AGAIN', `drawing capture #${id} read again`, user);
  readOnArrival({ kind: 'CAPTURE', captureId: id, why: `drawing capture #${id} read again by ${user.name}` });
  return { id };
}

const editable = (r: Row) => {
  if (r.status === 'RELEASED') throw new UserError('This BOM is released to production; upload a revised drawing for changes.');
  if (r.status === 'SUPERSEDED') throw new UserError('This capture is superseded by a newer drawing revision.');
};

/**
 * Header / dimensions / template / sets entered or confirmed by hand. A value typed or confirmed by
 * a person is MANUAL with confidence 1; untouched AI values keep their confidence.
 */
export async function saveCaptureInput(id: number, i: Record<string, unknown>, user: AuthUser) {
  const r = await load(id);
  editable(r);
  const cap = ((r.capture as unknown as CaptureResult) ?? blankCapture()) as CaptureResult;
  const params = { ...((r.params as unknown as DtrParams) ?? {}) } as DtrParams;
  const before = { header: cap.header, params, template: r.template, sets: r.sets };
  const pin = (i.params && typeof i.params === 'object' ? i.params : {}) as Record<string, { value?: unknown; confirm?: unknown }>;
  for (const d of DTR_PARAMS) {
    const x = pin[d.key];
    if (!x) continue;
    const raw = String(x.value ?? '').trim();
    if (raw === '') {
      delete params[d.key];
      continue;
    }
    const n = Number(raw);
    if (!Number.isFinite(n) || n <= 0 || n > 100000) throw new UserError(`${d.label}: enter a number of mm.`);
    const old = params[d.key];
    params[d.key] = old && old.value === n && !x.confirm ? old : { value: n, confidence: 1, source: 'MANUAL', note: old && old.value !== n && old.source === 'AI' ? `AI read ${old.value}` : (old?.note ?? null) };
  }
  const hin = (i.header && typeof i.header === 'object' ? i.header : {}) as Record<string, unknown>;
  const header = { ...cap.header };
  for (const f of HEADER_FIELDS) {
    if (!(f.key in hin)) continue;
    const v = String(hin[f.key] ?? '').trim().slice(0, 200) || null;
    if (v !== header[f.key]?.value) header[f.key] = { value: v, confidence: v ? 1 : 0, source: 'MANUAL' };
  }
  const template = i.template === 'AI_TAKEOFF' ? 'AI_TAKEOFF' : i.template === 'DTR_FENCING' ? 'DTR_FENCING' : r.template;
  let sets = r.sets;
  if (i.sets !== undefined && String(i.sets).trim() !== '') {
    const n = Number(i.sets);
    if (!Number.isInteger(n) || n <= 0 || n > 100000) throw new UserError('No. of sets must be a whole number.');
    sets = n;
  }
  const after = { header, params, template, sets };
  await prisma.$transaction(async (tx) => {
    await tx.drawingCapture.update({ where: { id }, data: { capture: json({ ...cap, header }), params: json(params), template, sets } });
    await audit(tx, user, 'drawing_captures', id, 'captured values (manual entry / confirmation)', before, after);
  });
  return { id };
}

/** kg/m from the GTP Sections master by section label (null when the section is not there). */
async function kgLookup() {
  const rows = await prisma.sectionMaster.findMany({ select: { sectionKey: true, kgPerM: true } });
  const m = new Map(rows.map((r) => [r.sectionKey, r.kgPerM.toNumber()]));
  return (label: string) => {
    const k = sectionKey(label);
    return k ? (m.get(k) ?? null) : null;
  };
}

/** Make the DRAFT BOM: parametric template (DTR fencing) or AI take-off. Never guesses a missing value. */
export async function generateBom(id: number, user: AuthUser) {
  const r = await load(id);
  editable(r);
  if (!r.sets) throw new UserError('Enter the no. of sets (from the PO) first.');
  const cap = (r.capture as unknown as CaptureResult) ?? blankCapture();
  const kg = await kgLookup();
  let bom: DraftBom;
  if ((r.template ?? 'DTR_FENCING') === 'DTR_FENCING') {
    const { sections, notes } = dtrSectionsFromGtp(cap.gtp);
    const kgPerM: Record<string, number | null> = {};
    for (const s of Object.values(sections)) kgPerM[s] = kg(s);
    try {
      bom = dtrFencingBom({ params: (r.params as unknown as DtrParams) ?? {}, sets: r.sets, sections, kgPerM: Object.fromEntries(Object.entries(kgPerM).filter(([, v]) => v !== null)) as Record<string, number> });
    } catch (e) {
      if (e instanceof MissingParamError) throw new UserError(`Cannot make the BOM – ${e.message}. These are never guessed.`);
      throw e;
    }
    bom.openPoints.unshift(...notes);
    for (const rm of cap.remarks.filter((x) => x.kind === 'HANDWRITTEN_CORRECTION')) bom.openPoints.push(`Client handwritten correction on the drawing: "${rm.text}" – check it is applied.`);
  } else {
    if (!cap.members.length) throw new UserError('No members captured from the drawing: AI take-off needs the AI reading (Gemini). Use the DTR fencing template or enter the BOM by hand (BOM tab).');
    bom = takeoffBom(cap, r.sets, kg);
  }
  await prisma.$transaction(async (tx) => {
    await tx.drawingCapture.update({ where: { id }, data: { bom: json(bom), status: 'BOM_DRAFT', validatedByName: null, validatedAt: null } });
    await audit(tx, user, 'drawing_captures', id, 'BOM DRAFT GENERATED', r.bom ? (r.bom as unknown as DraftBom).wtPerSetKg : null, { template: bom.template, lines: bom.lines.length, wtPerSetKg: bom.wtPerSetKg, totalWtKg: bom.totalWtKg });
  });
  return { id, lines: bom.lines.length, wtPerSetKg: bom.wtPerSetKg };
}

const r3 = (v: number) => Math.round(v * 1000 + 1e-6) / 1000;

/** Correct one BOM line (length / qty per set / section) – logged; the BOM goes back to draft. */
export async function updateBomLine(id: number, mark: string, i: Record<string, unknown>, user: AuthUser) {
  const r = await load(id);
  editable(r);
  const bom = r.bom as unknown as DraftBom | null;
  if (!bom) throw new UserError('Generate the BOM first.');
  const line = bom.lines.find((l) => l.mark === mark);
  if (!line) throw new UserError(`Mark ${mark} is not in the BOM.`);
  const before = { lengthMm: line.lengthMm, qtyPerSet: line.qtyPerSet, section: line.section };
  if (i.lengthMm !== undefined) {
    const n = Number(i.lengthMm);
    if (!Number.isInteger(n) || n <= 0 || n > 20000) throw new UserError('Length must be a whole number of mm.');
    line.lengthMm = n;
  }
  if (i.qtyPerSet !== undefined) {
    const n = Number(i.qtyPerSet);
    if (!Number.isInteger(n) || n < 0 || n > 10000) throw new UserError('Qty per set must be a whole number.');
    line.qtyPerSet = n;
  }
  if (i.section !== undefined && String(i.section).trim()) {
    line.section = String(i.section).trim().slice(0, 60);
    line.kgPerM = (await kgLookup())(line.section) ?? line.kgPerM;
  }
  const uw = line.category === 'BOUGHT_OUT' && line.lengthMm === null ? line.kgPerM : line.kgPerM !== null && line.lengthMm !== null ? (line.kgPerM * line.lengthMm) / 1000 : null;
  line.unitWtKg = uw === null ? null : r3(uw);
  line.wtPerSetKg = uw === null ? null : r3(uw * line.qtyPerSet);
  line.totalQty = line.qtyPerSet * bom.sets;
  line.totalWtKg = uw === null ? null : r3(uw * line.qtyPerSet * bom.sets);
  line.confidence = 1;
  line.flags = [...line.flags.filter((f) => !f.startsWith('Low-confidence')), `Corrected by ${user.name}`];
  bom.wtPerSetKg = r3(bom.lines.reduce((a, l) => a + (l.wtPerSetKg ?? 0), 0));
  bom.totalWtKg = r3(bom.wtPerSetKg * bom.sets);
  await prisma.$transaction(async (tx) => {
    await tx.drawingCapture.update({ where: { id }, data: { bom: json(bom), status: 'BOM_DRAFT', validatedByName: null, validatedAt: null } });
    await audit(tx, user, 'drawing_captures', id, `BOM line ${mark}`, before, { lengthMm: line.lengthMm, qtyPerSet: line.qtyPerSet, section: line.section });
  });
  return { id };
}

async function ctxFor(r: Row, cap: CaptureResult, preparedBy: string): Promise<DrawingContext> {
  if (r.itemId) {
    const item = await prisma.itemTable.findUnique({ where: { id: r.itemId }, select: { docketNoQtnNo: true, itemNameParty: true } });
    const no = item?.docketNoQtnNo ? normalizeDocketNo(item.docketNoQtnNo) : '';
    const d = no ? await prisma.dockerPartyName.findFirst({ where: { docketNoQtnNo: { equals: no, mode: 'insensitive' } }, select: { partyName: true, state: true, deliveryState: true } }) : null;
    return {
      company: COMPANY,
      poNumber: `Offer – docket ${no || '?'} item #${r.itemId}`,
      client: d?.partyName ?? null,
      projectRef: item?.itemNameParty?.slice(0, 80) ?? null,
      state: d?.deliveryState ?? d?.state ?? null,
      parent: { drawingNo: cap.header.drawingNo.value, revision: cap.header.revision.value, approvalRef: cap.header.approvalRef.value },
      finish: cap.gtp.find((g) => g.finish)?.finish || 'As per GTP',
      date: todayIst(),
      preparedBy,
    };
  }
  return orderCtx(r.orderId!, cap, preparedBy);
}

async function orderCtx(orderId: number, cap: CaptureResult, preparedBy: string): Promise<DrawingContext & { poNumber: string }> {
  const o = await prisma.order.findUnique({ where: { id: orderId }, select: { poNumber: true, client: true, project: true, endClient: true, scheme: true, poDate: true, state: true, docket: { select: { partyName: true, state: true, deliveryState: true } } } });
  if (!o) throw new UserError('Order not found.');
  return {
    company: COMPANY,
    poNumber: o.poNumber,
    client: orderClientLabel({ ...o, state: o.state ?? o.docket.deliveryState ?? o.docket.state ?? null }),
    projectRef: o.project,
    state: o.state ?? o.docket.deliveryState ?? o.docket.state ?? null,
    parent: { drawingNo: cap.header.drawingNo.value, revision: cap.header.revision.value, approvalRef: cap.header.approvalRef.value },
    finish: cap.gtp.find((g) => g.finish)?.finish || 'As per GTP (steel primer + two coats synthetic enamel)',
    date: todayIst(),
    preparedBy,
  };
}

/**
 * Part drawings (one per mark) and the item assembly drawing from the BOM. Earlier drawings of the
 * order (older revision / capture) are marked SUPERSEDED; links always open the latest.
 */
export async function generateDrawings(id: number, user: AuthUser) {
  const r = await load(id);
  editable(r);
  const bom = r.bom as unknown as DraftBom | null;
  if (!bom) throw new UserError('Generate the BOM first.');
  const cap = (r.capture as unknown as CaptureResult) ?? blankCapture();
  const ctx = await ctxFor(r, cap, user.name);
  if (r.itemId) return generateItemAssembly(r, bom, cap, ctx, user);
  const orderId = r.orderId!;
  const base = `CB/O${orderId}/${r.template === 'AI_TAKEOFF' ? 'ITEM' : 'DTRF'}`;
  const prev = await prisma.generatedDrawing.findMany({ where: { orderId }, select: { id: true, rev: true, drawingNo: true, status: true, kind: true, markNo: true } });
  // User 04-12-2026: a part drawing once validated is never regenerated – its current drawing stays, no new revision.
  const vals = await prisma.drawingValidation.findMany({ where: { orderId, unitKind: 'PART', status: 'VALIDATED', deletedAt: null }, select: { markNo: true, drawingRef: true } });
  const validRefs = new Set(vals.map((v) => v.drawingRef));
  const frozen = new Map(prev.filter((p) => p.kind === 'PART' && p.status !== 'SUPERSEDED' && p.markNo && validRefs.has(`GD:${p.id}`)).map((p) => [p.markNo!.toUpperCase(), p.id]));
  const rev = prev.length ? Math.max(...prev.map((p) => p.rev)) + 1 : 0;
  const status = 'DRAFT';
  const parts: PartDrawingModel[] = buildPartModels(bom, base, (mark) => ({ drawingNo: partDrawingNo(base, mark), rev, status }), ctx).filter((p) => !frozen.has(p.mark.toUpperCase()));
  // Process stages on each part sheet (Puja 07-12-2026): the mark's route (edited > card > register) + kerf.
  const stageInfo = await stageInfoFor(orderId);
  for (const p of parts) withStageInfo(p, stageInfo, p.mark);
  const dims = Object.fromEntries(Object.entries((r.params as unknown as DtrParams) ?? {}).map(([k, v]) => [k, v?.value ?? null]));
  const assy: AssemblyDrawingModel = buildAssemblyModel(bom, base, { drawingNo: assemblyDrawingNo(base), rev, status }, ctx, { title: cap.header.title.value || (r.template === 'DTR_FENCING' ? 'DTR fencing – 1 set' : 'Item'), dims, assemblies: cap.assemblies ?? null });
  await prisma.$transaction(async (tx) => {
    const keep = new Set(frozen.values());
    const live = prev.filter((p) => p.status !== 'SUPERSEDED' && !keep.has(p.id)).map((p) => p.id);
    if (live.length) await tx.generatedDrawing.updateMany({ where: { id: { in: live } }, data: { status: 'SUPERSEDED', supersededAt: new Date() } });
    await tx.drawingCapture.updateMany({ where: { orderId, id: { not: id }, status: { notIn: ['SUPERSEDED'] } }, data: { status: 'SUPERSEDED', supersededById: id } });
    for (const p of parts) await tx.generatedDrawing.create({ data: { captureId: id, orderId, kind: 'PART', markNo: p.mark.toUpperCase(), drawingNo: p.ref.drawingNo, rev, status, data: json(p), createdByName: user.name } });
    await tx.generatedDrawing.create({ data: { captureId: id, orderId, kind: 'ASSEMBLY', markNo: null, drawingNo: assy.ref.drawingNo, rev, status, data: json(assy), createdByName: user.name } });
    await tx.drawingCapture.update({ where: { id }, data: { status: 'BOM_DRAFT', validatedByName: null, validatedAt: null } });
    await audit(tx, user, 'generated_drawings', id, 'GENERATED', live.length ? `${live.length} drawing(s) superseded` : null, { rev, parts: parts.length, kept: frozen.size, assembly: assy.ref.drawingNo });
  });
  return { rev, parts: parts.length, keptValidated: frozen.size };
}

/** Offer stage: the item assembly drawing (parts list by mark) only; part drawings are made after the PO. */
async function generateItemAssembly(r: Row, bom: DraftBom, cap: CaptureResult, ctx: DrawingContext, user: AuthUser) {
  const itemId = r.itemId!;
  const base = `CB/I${itemId}/${r.template === 'AI_TAKEOFF' ? 'ITEM' : 'DTRF'}`;
  const prev = await prisma.generatedDrawing.findMany({ where: { itemId }, select: { id: true, rev: true, status: true } });
  const rev = prev.length ? Math.max(...prev.map((p) => p.rev)) + 1 : 0;
  const dims = Object.fromEntries(Object.entries((r.params as unknown as DtrParams) ?? {}).map(([k, v]) => [k, v?.value ?? null]));
  const assy = buildAssemblyModel(bom, base, { drawingNo: assemblyDrawingNo(base), rev, status: 'DRAFT' }, ctx, { title: cap.header.title.value || (r.template === 'DTR_FENCING' ? 'DTR fencing – 1 set' : 'Item'), dims, assemblies: cap.assemblies ?? null });
  await prisma.$transaction(async (tx) => {
    const live = prev.filter((p) => p.status !== 'SUPERSEDED').map((p) => p.id);
    if (live.length) await tx.generatedDrawing.updateMany({ where: { id: { in: live } }, data: { status: 'SUPERSEDED', supersededAt: new Date() } });
    await tx.generatedDrawing.create({ data: { captureId: r.id, itemId, kind: 'ASSEMBLY', markNo: null, drawingNo: assy.ref.drawingNo, rev, status: 'DRAFT', data: json(assy), createdByName: user.name } });
    await audit(tx, user, 'generated_drawings', r.id, 'GENERATED (offer assembly)', live.length ? `${live.length} drawing(s) superseded` : null, { itemId, rev, assembly: assy.ref.drawingNo });
  });
  return { rev, parts: 0 };
}

/** Production (Satya) validates the BOM and drawings against the approved drawing. */
export async function validateCapture(id: number, remarks: string, user: AuthUser) {
  const r = await load(id);
  editable(r);
  if (!r.orderId) throw new UserError('Offer-stage drawings are confirmed with the item BOM on the costing page; production validates after the PO.');
  const bom = r.bom as unknown as DraftBom | null;
  if (!bom) throw new UserError('Generate the BOM first.');
  const dws = await prisma.generatedDrawing.count({ where: { captureId: id, status: { not: 'SUPERSEDED' } } });
  if (!dws) throw new UserError('Generate the part and assembly drawings first.');
  if (r.template !== 'AI_TAKEOFF') {
    const params = (r.params as unknown as DtrParams) ?? {};
    const low = DTR_PARAMS.filter((d) => params[d.key] && params[d.key]!.confidence < LOW_CONFIDENCE).map((d) => d.label);
    if (low.length) throw new UserError(`Confirm the low-confidence dimensions first: ${low.join(', ')}.`);
  }
  const unset = bom.lines.filter((l) => l.category === 'STRUCTURE' && (l.lengthMm === null || l.qtyPerSet <= 0 || !l.section)).map((l) => l.mark);
  if (unset.length) throw new UserError(`Length / qty / section missing for: ${unset.join(', ')}.`);
  await prisma.$transaction(async (tx) => {
    await tx.drawingCapture.update({ where: { id }, data: { status: 'VALIDATED', validatedByName: user.name, validatedAt: new Date(), validateRemarks: remarks.trim().slice(0, 1000) || null } });
    await tx.generatedDrawing.updateMany({ where: { captureId: id, status: { not: 'SUPERSEDED' } }, data: { status: 'VALIDATED' } });
    await audit(tx, user, 'drawing_captures', id, 'VALIDATED', 'BOM_DRAFT', { remarks, lines: bom.lines.length });
  });
  return { id };
}

/**
 * Release to production: the validated BOM becomes the order's BOM upload (DRAFT, then confirmed on
 * the BOM tab as usual) so the indent, cutting plan and job cards are made from it.
 */
export async function releaseCapture(id: number, replaceBom: boolean, user: AuthUser) {
  const r = await load(id);
  if (r.status !== 'VALIDATED') throw new UserError('Only a BOM validated by production can be released.');
  if (!r.orderId) throw new UserError('This drawing is for a docket item (offer stage), not an order.');
  const orderId = r.orderId;
  const bom = r.bom as unknown as DraftBom;
  const current = await prisma.bomUpload.findFirst({ where: { orderId }, orderBy: { id: 'desc' }, select: { id: true, status: true, fileName: true } });
  if (current && !replaceBom) throw new UserError(`The order already has a BOM (${current.fileName}, ${current.status}). Confirm to replace it with this drawing BOM as the new version.`);
  const dws = await prisma.generatedDrawing.findMany({ where: { captureId: id, kind: 'PART', status: { not: 'SUPERSEDED' } }, select: { markNo: true, drawingNo: true } });
  const saleRules = await (await import('@/modules/bom/server/saleItems')).loadSaleItemRules();
  const hdr = ((r.capture as unknown as CaptureResult) ?? blankCapture()).header.drawingNo;
  const clientDrawingNo = hdr?.value && (hdr.confidence ?? 0) >= LOW_CONFIDENCE ? String(hdr.value).trim().slice(0, 150) : null;
  let saleLines: import('@/lib/bom/saleItems').SaleLine[] = [];
  const res = await prisma.$transaction(
    async (tx) => {
      const up = await tx.bomUpload.create({
        data: { orderId, fileName: `Drawing BOM – ${r.fileName}`.slice(0, 255), sheetName: null, columnMap: json({}), rowCount: bom.lines.length, uploadedById: user.id, uploadedByName: user.name, source: 'DRAWING_CAPTURE' },
      });
      // Per-piece sale items clubbed in the structure BOM (Puja 09-12-2026): badge in raw, structure weight 0.
      const tagged = tagSalePieces(
        bom.lines.map((l, i) => ({
          uploadId: up.id,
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
          // Puja 10-12-2026: "Drawing" is the CLIENT's approved drawing no. (title block of the captured sheet, when read
          // with confidence); our generated part drawing no. is kept apart as partDrawingNo – never the approved drawing.
          raw: { Drawing: clientDrawingNo, partDrawingNo: dws.find((d) => d.markNo === l.mark.toUpperCase())?.drawingNo ?? null, source: `drawing capture #${id}`, basis: l.basis } as Record<string, unknown>,
        })),
        saleRules,
      );
      saleLines = tagged.lines;
      await tx.bomPiece.createMany({ data: tagged.pieces.map((p) => ({ ...p, raw: json(p.raw) })) });
      // Rule 228: decisions of the previous BOM carried over + scope check against the PO's BOQ (amber, never a block);
      // then the flags (a removed row never makes a mark-length clash).
      await afterBomRead(tx, up.id, user);
      await recheckUpload(tx, up.id);
      await tx.drawingCapture.update({ where: { id }, data: { status: 'RELEASED', releasedByName: user.name, releasedAt: new Date(), bomUploadId: up.id } });
      await tx.generatedDrawing.updateMany({ where: { captureId: id, status: 'VALIDATED' }, data: { status: 'RELEASED' } });
      await audit(tx, user, 'drawing_captures', id, 'RELEASED', current ? `BOM upload #${current.id}` : null, { bomUploadId: up.id, lines: bom.lines.length, totalWtKg: bom.totalWtKg });
      return { bomUploadId: up.id };
    },
    { timeout: 60_000 },
  );
  void (await import('@/modules/bom/server/saleItems')).afterOrderBomSaved(res.bomUploadId, orderId, saleLines, user.name);
  // Daily production entries typed by hand before the BOM was loaded ("Manual – to be mapped").
  await (await import('@/modules/production/server/dailyEntry')).mapAfterBomUpload(orderId, user);
  return res;
}

/** PDF of one generated drawing (in-app viewing only). */
export async function generatedDrawingPdf(id: number) {
  const d = await prisma.generatedDrawing.findUnique({ where: { id } });
  if (!d) throw new UserError('Drawing not found.');
  const model = d.data as unknown as PartDrawingModel | AssemblyDrawingModel;
  // The stored status is shown on the sheet (SUPERSEDED / DRAFT / VALIDATED / RELEASED).
  model.ref = { ...model.ref, status: d.status };
  // Stored before the process stages: the mark's route / kerf at render time (the stored record is not changed).
  if (model.kind === 'PART' && (model.route == null || model.kerfMm == null)) withStageInfo(model, await stageInfoFor(d.orderId), d.markNo, model.mark);
  const bytes = await renderGeneratedDrawingPdf(model);
  return { bytes, fileName: `${d.drawingNo.replace(/[^A-Za-z0-9-]+/g, '_')}_Rev${d.rev}.pdf` };
}

/** Latest part drawing of a mark on an order (the machine load / job card link). */
export async function partDrawingIdFor(orderId: number, mark: string) {
  const d = await prisma.generatedDrawing.findFirst({ where: { orderId, kind: 'PART', markNo: mark.trim().toUpperCase(), status: { not: 'SUPERSEDED' } }, orderBy: { id: 'desc' }, select: { id: true } });
  return d?.id ?? null;
}
