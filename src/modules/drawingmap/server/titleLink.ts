import 'server-only';
import { Prisma } from '@prisma/client';
import { PDFDocument } from 'pdf-lib';
import { prisma } from '@/lib/prisma';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { UserError } from '@/lib/actionResult';
import { archiveFile, getObject, s3Configured } from '@/lib/s3';
import { geminiJson, geminiMimeOf, getGeminiLiteModel, N8N_MAX_INLINE_BYTES } from '@/lib/gemini';
import { cmpRev, drawingKey } from '@/lib/drawingmap/mapping';
import { normaliseCapture } from '@/lib/drawingCapture/capture';
import {
  AIDWG_LIST,
  TITLE_PROMPT,
  TITLE_READ_PURPOSE,
  TITLE_SCHEMA,
  aidwgRowKey,
  aidwgTargetRef,
  cleanRevision,
  cleanSheet,
  normaliseTitleReading,
  linkProblem,
  planTitleLinks,
  splitFileName,
  titleReadKey,
  type TitleGroup,
  type TitleReading,
} from '@/lib/drawingmap/titleLink';
import { numSetting } from '@/lib/orderExec/settings';
import { execSettings } from '@/modules/orderExec/server/common';
import { aiAvailable, sha256 } from '@/modules/bomCheck/server/extract';
import { saveFix } from '@/modules/fix/server/records';
import { approvedRefs } from './approvedRefs';
import { saveDrawingFile } from './files';
import { fallbackOrderDocFiles, knownDrawingNosFor, orderBomDrawingNos, recordDwgCheck, relabelByFileName } from './titleRules';

// Approved sheets inside the PO documents (Puja 07-12-2026). After the file-name rule step, a PO-document drawing still
// stored under its file name is read ONCE (title block per page, lite model, thinking off, cached per file hash in
// drawing_ai_extracts under "title1:<sha256>") – only while the order has BOM drawing nos. without a sheet and within
// exec_settings APPROVED_DWG_AI_MAX readings per run. Exact drawing-key match to the BOM only. One drawing = the file
// row is relabelled; a combined PDF = the pages of each drawing are split into their own file. Every AI link is applied
// at once, written to edit_logs and recorded in the Fix list "aidwg" for Puja's AI review (not OK = undone).

const BY = 'Scheduler (automatic)';
export const SYSTEM_USER: AuthUser = { id: 0, username: 'scheduler', name: BY, role: 'User' as AuthUser['role'] };

export interface LinkRunResult {
  orderId: number;
  ruleRelabelled: number;
  aiRelabelled: number;
  split: number;
  aiReadings: number;
  linked: string[];
  notes: string[];
}

/** Stored title reading of a file (title1:<sha>), else a one-page file's full drawing capture (its header drawing no.). */
async function storedReading(hash: string, pageCount: number | null): Promise<TitleReading | null> {
  const t = await prisma.drawingAiExtract.findUnique({ where: { sha256: titleReadKey(hash) }, select: { capture: true } }).catch(() => null);
  if (t) return normaliseTitleReading(t.capture);
  if (pageCount !== 1) return null;
  const full = await prisma.drawingAiExtract.findUnique({ where: { sha256: hash }, select: { capture: true } }).catch(() => null);
  if (!full) return null;
  const h = normaliseCapture(full.capture).header;
  if (!h.drawingNo?.value) return null;
  return { pages: [{ page: 1, drawingNo: String(h.drawingNo.value), revision: cleanRevision(h.revision?.value), sheet: cleanSheet(h.sheet?.value), confidence: h.drawingNo.confidence }] };
}

async function pdfPageCount(bytes: Uint8Array): Promise<number | null> {
  try {
    return (await PDFDocument.load(bytes, { ignoreEncryption: true })).getPageCount();
  } catch {
    return null;
  }
}

/** Library (approved_drawings, APPROVED) latest revision per drawing key – a file is linked only when its revision matches. */
async function libraryRevisions(): Promise<Map<string, { drawingNo: string; revision: string | null }>> {
  const rows = await prisma.approvedDrawing.findMany({ where: { status: 'APPROVED' }, select: { drawingNo: true, revision: true } }).catch(() => []);
  const out = new Map<string, { drawingNo: string; revision: string | null }>();
  for (const r of rows.sort((a, b) => cmpRev(a.revision, b.revision))) if (!out.has(drawingKey(r.drawingNo))) out.set(drawingKey(r.drawingNo), r);
  return out;
}

/**
 * Validate before linking (Puja 08-12-2026, Lanarsy): a file read as a library drawing whose revision does not match
 * the library row is NOT linked – it goes to "Needs check" (fix_records list dwgcheck, NOTED = open; shown on the
 * Approved Drawing Library with a Fix button). null = OK to link.
 */
async function needsCheck(f: { id: number; fileName: string; orderId: number | null }, g: { drawingNo: string; revision: string | null; pages: number[] }, lib: Map<string, { drawingNo: string; revision: string | null }>, user: AuthUser, notes: string[]): Promise<boolean> {
  const why = linkProblem({ drawingNo: g.drawingNo, revision: g.revision }, lib.get(drawingKey(g.drawingNo)) ?? null);
  if (!why) return false;
  notes.push(`Needs check – ${f.fileName} → ${g.drawingNo}: ${why}. Not linked.`);
  await recordDwgCheck({ fileId: f.id, fileName: f.fileName, orderId: f.orderId, drawingNo: g.drawingNo, revision: g.revision, pages: g.pages, why }, user).catch((e) => notes.push(`Needs-check record not saved (${(e as Error).message})`));
  return true;
}

/** Ids of rows whose AI link Puja undid (not OK / Admin undo): never linked again by the job. */
async function undoneRows(): Promise<Set<string>> {
  const rows = await prisma.fixRecord.findMany({ where: { listKey: AIDWG_LIST, status: 'UNDONE' }, select: { rowKey: true } }).catch(() => []);
  return new Set(rows.map((r) => r.rowKey));
}

async function recordAiLink(rowKey: string, target: Parameters<typeof aidwgTargetRef>[0], label: string, user: AuthUser, notes: string[]) {
  await saveFix({ listKey: AIDWG_LIST, rowKey, action: 'LINK', ruleOk: true, ai: true, targetRef: aidwgTargetRef(target), targetLabel: label.slice(0, 300), ruleNote: 'Drawing no. read from the title block (exact match to the BOM)', owner: 'Production' }, user).catch((e) =>
    notes.push(`AI review record not saved (${(e as Error).message}) – the link is in edit_logs`),
  );
}

/**
 * Link the approved sheets inside one order's PO documents: rule step, then (opts.allowAi) the title-block reading.
 * `budget.left` = AI readings still allowed in this run (shared across orders by the job).
 */
export async function linkSheetsForOrder(orderId: number, user: AuthUser | null, budget: { left: number }, opts: { allowAi?: boolean } = {}): Promise<LinkRunResult> {
  const res: LinkRunResult = { orderId, ruleRelabelled: 0, aiRelabelled: 0, split: 0, aiReadings: 0, linked: [], notes: [] };
  const by = user ?? SYSTEM_USER;
  const known = await knownDrawingNosFor(orderId);
  const rule = await relabelByFileName(orderId, user, known);
  res.ruleRelabelled = rule.relabelled.length;
  res.linked.push(...rule.relabelled.map((r) => `${r.drawingNo} (file name)`));

  const bomNos = await orderBomDrawingNos(orderId);
  if (!bomNos.length) return res;
  const refs = await approvedRefs(bomNos, orderId);
  const wanted = new Map(bomNos.filter((n) => refs.get(drawingKey(n))?.state !== 'AVAILABLE').map((n) => [drawingKey(n), n]));
  if (!wanted.size) return res;
  const files = await fallbackOrderDocFiles(orderId, known);
  if (!files.length) return res;
  if (!s3Configured) {
    res.notes.push('File storage is not configured – PO drawings cannot be read.');
    return res;
  }
  const undone = await undoneRows();
  const libRev = await libraryRevisions();
  const ai = opts.allowAi === false ? { ok: false, reason: 'AI not used in this run' } : await aiAvailable();

  for (const f of files) {
    if (!wanted.size) break;
    const obj = await getObject(f.s3Key).catch(() => null);
    if (!obj) {
      res.notes.push(`${f.fileName}: file not found in storage`);
      continue;
    }
    const bytes = Buffer.from(obj.body);
    const mime = f.mimeType && f.mimeType !== 'application/octet-stream' ? f.mimeType : (geminiMimeOf(f.fileName) ?? obj.contentType);
    const isPdf = /pdf/i.test(mime) || /\.pdf$/i.test(f.fileName);
    const pages = isPdf ? await pdfPageCount(bytes) : 1;
    const hash = sha256(bytes);
    let reading = await storedReading(hash, pages);
    if (!reading) {
      if (!ai.ok) {
        res.notes.push(`${f.fileName}: not read yet (${ai.reason ?? 'AI unavailable'})`);
        continue;
      }
      if (budget.left <= 0) {
        res.notes.push(`${f.fileName}: not read – AI readings per run used up (exec_settings APPROVED_DWG_AI_MAX)`);
        continue;
      }
      if (!/pdf|image\//i.test(mime)) {
        res.notes.push(`${f.fileName}: not a PDF / image`);
        continue;
      }
      if (bytes.length > N8N_MAX_INLINE_BYTES) {
        res.notes.push(`${f.fileName}: ${(bytes.length / 1048576).toFixed(1)} MB – too large to read`);
        continue;
      }
      budget.left--;
      try {
        const { data, model } = await geminiJson<unknown>({
          files: [{ mimeType: isPdf ? 'application/pdf' : mime, data: bytes, name: f.fileName }],
          prompt: TITLE_PROMPT,
          schema: TITLE_SCHEMA,
          model: getGeminiLiteModel(),
          thinkingBudget: 0,
          maxOutputTokens: 8192,
          timeoutMs: 180_000,
          purpose: TITLE_READ_PURPOSE,
          refTable: 'drawing_files',
          refId: f.id,
        });
        reading = normaliseTitleReading(data);
        res.aiReadings++;
        await prisma.drawingAiExtract
          .upsert({
            where: { sha256: titleReadKey(hash) },
            create: { sha256: titleReadKey(hash), fileName: f.fileName.slice(0, 255), s3Key: f.s3Key, mimeType: mime, model, capture: reading as unknown as Prisma.InputJsonValue, createdByName: by.name },
            update: {},
          })
          .catch(() => null);
      } catch (e) {
        res.notes.push(`${f.fileName}: AI reading failed (${(e as Error).message})`);
        continue;
      }
    }

    const plan = planTitleLinks(reading, [...wanted.values()]);
    if (plan.mode === 'NONE') {
      res.notes.push(`${f.fileName}: ${plan.why}`);
      continue;
    }
    if (plan.mode === 'RELABEL') {
      const g = plan.group;
      const rowKey = aidwgRowKey(f.id, g.drawingNo);
      if (undone.has(rowKey)) continue;
      if (await needsCheck(f, g, libRev, by, res.notes)) continue;
      const old = { drawingNo: f.drawingNo, revision: f.revision, sheet: f.sheet };
      const next = { drawingNo: g.drawingNo, revision: g.revision ?? f.revision, sheet: g.sheet ?? f.sheet };
      await prisma.$transaction(async (tx) => {
        await tx.drawingFile.update({ where: { id: f.id }, data: next });
        await tx.editLog.create({ data: { tableName: 'drawing_files', recordId: f.id, fieldName: 'drawing_no', oldValue: JSON.stringify(old), newValue: JSON.stringify({ ...next, rule: 'AI title-block reading = BOM drawing no.', pages: g.pages, fileName: f.fileName }), ...auditUser(by) } });
      });
      await recordAiLink(rowKey, { op: 'RELABEL', fileId: f.id, old, drawingNo: g.drawingNo }, `${g.drawingNo} ← ${f.fileName}`, by, res.notes);
      wanted.delete(g.key);
      res.aiRelabelled++;
      res.linked.push(`${g.drawingNo} (AI, ${f.fileName})`);
      continue;
    }
    if (!isPdf) continue;
    let src: PDFDocument;
    try {
      src = await PDFDocument.load(bytes, { ignoreEncryption: true });
    } catch (e) {
      res.notes.push(`${f.fileName}: PDF could not be opened (${(e as Error).message})`);
      continue;
    }
    for (const g of plan.groups) {
      const rowKey = aidwgRowKey(f.id, g.drawingNo);
      if (undone.has(rowKey) || !wanted.has(g.key)) continue;
      if (await needsCheck(f, g, libRev, by, res.notes)) continue;
      const made = await splitOut(src, g, f, orderId, by).catch((e: Error) => {
        res.notes.push(`${f.fileName} → ${g.drawingNo}: split failed (${e.message})`);
        return null;
      });
      if (!made) continue;
      await recordAiLink(rowKey, { op: 'SPLIT', fileId: made.id, fromFileId: f.id, drawingNo: g.drawingNo, pages: g.pages }, `${g.drawingNo} ← ${f.fileName} page ${g.pages.join(', ')}`, by, res.notes);
      wanted.delete(g.key);
      res.split++;
      res.linked.push(`${g.drawingNo} (AI, ${f.fileName} p. ${g.pages.join(', ')})`);
    }
  }
  return res;
}

/** One PDF of a drawing's pages from a combined file -> S3 -> approved drawing file of the order (edit_logs). */
async function splitOut(src: PDFDocument, g: TitleGroup, f: { id: number; fileName: string }, orderId: number, user: AuthUser) {
  const count = src.getPageCount();
  const idx = g.pages.map((p) => p - 1).filter((i) => i >= 0 && i < count);
  if (!idx.length) throw new Error('page numbers outside the file');
  const out = await PDFDocument.create();
  for (const p of await out.copyPages(src, idx)) out.addPage(p);
  const buf = Buffer.from(await out.save());
  const name = splitFileName(g.drawingNo, f.fileName);
  const key = await archiveFile(`drawing-files/order-${orderId}`, name, buf, 'application/pdf');
  if (!key) throw new Error('file storage is not configured');
  const row = await saveDrawingFile(
    { kind: 'APPROVED', orderId, approvedDrawingId: null, drawingNo: g.drawingNo, basisDrawingNo: null, revision: g.revision ?? '0', sheet: g.sheet, marks: [], fileName: name, s3Key: key, mimeType: 'application/pdf', sizeBytes: buf.length, source: 'ORDER_DOCUMENT', orderDocumentId: null },
    user,
  );
  await prisma.editLog.create({ data: { tableName: 'drawing_files', recordId: row.id, fieldName: 'ai_link', oldValue: null, newValue: JSON.stringify({ drawingNo: g.drawingNo, fromFileId: f.id, fromFile: f.fileName, pages: g.pages, rule: 'AI title-block reading = BOM drawing no.' }), ...auditUser(user) } });
  return row;
}

/** AI readings allowed per run (exec_settings APPROVED_DWG_AI_MAX, default 20). Rule 242: a cap, never a switch – at least 1. */
export async function aiMaxPerRun(): Promise<number> {
  return Math.max(1, Math.round(numSetting(await execSettings(), 'APPROVED_DWG_AI_MAX')));
}

/** "Find sheets in PO documents" for one order (button on Part & approved drawings). */
export async function findSheetsInPoDocs(orderId: number, user: AuthUser) {
  if (!(await prisma.order.findUnique({ where: { id: orderId }, select: { id: true } }))) throw new UserError('Order not found.');
  const r = await linkSheetsForOrder(orderId, user, { left: await aiMaxPerRun() });
  const n = r.ruleRelabelled + r.aiRelabelled + r.split;
  return { ...r, message: n ? `Linked ${n} approved sheet(s): ${r.linked.join('; ')}.${r.notes.length ? ` Notes: ${r.notes.join('; ')}` : ''}` : `No new sheet linked.${r.notes.length ? ` ${r.notes.join('; ')}` : ' No PO drawing file is left unmatched, or every BOM drawing no. already has its sheet.'}` };
}

/**
 * Daily job 'approved-drawing-link': live orders (cancel_status IS NULL) with a BOM and PO drawing files. Orders whose
 * BOM drawing nos. all have a sheet are left out inside linkSheetsForOrder (no file is read for them).
 */
export async function runApprovedDrawingLink() {
  const orders = await prisma.$queryRaw<{ id: number }[]>(Prisma.sql`SELECT o.id FROM orders o
    WHERE o.cancel_status IS NULL
      AND EXISTS (SELECT 1 FROM bom_uploads u WHERE u.order_id = o.id)
      AND EXISTS (SELECT 1 FROM drawing_files f WHERE f.order_id = o.id AND f.kind = 'APPROVED' AND f.source = 'ORDER_DOCUMENT' AND f.status = 'CURRENT')
    ORDER BY o.id`);
  const budget = { left: await aiMaxPerRun() };
  const out: LinkRunResult[] = [];
  for (const o of orders) {
    try {
      const r = await linkSheetsForOrder(o.id, null, budget);
      if (r.ruleRelabelled || r.aiRelabelled || r.split || r.notes.length) out.push(r);
    } catch (e) {
      out.push({ orderId: o.id, ruleRelabelled: 0, aiRelabelled: 0, split: 0, aiReadings: 0, linked: [], notes: [`failed: ${(e as Error).message}`] });
    }
  }
  return {
    orders: orders.length,
    linked: out.reduce((s, r) => s + r.ruleRelabelled + r.aiRelabelled + r.split, 0),
    aiReadings: out.reduce((s, r) => s + r.aiReadings, 0),
    aiLeft: budget.left,
    results: out,
  };
}

// ---------------------------------------------------------------- undo (Fix provider aidwg)

/** Reverse an AI link: relabelled row -> old drawing no. / revision / sheet; split-out row -> SUPERSEDED (never deleted). */
export async function undoAiDrawingLink(target: Parameters<typeof aidwgTargetRef>[0], user: AuthUser) {
  const f = await prisma.drawingFile.findUnique({ where: { id: target.fileId } });
  if (!f) return;
  if (target.op === 'RELABEL') {
    if (drawingKey(f.drawingNo) !== drawingKey(target.drawingNo)) return; // changed since – leave it
    await prisma.$transaction(async (tx) => {
      await tx.drawingFile.update({ where: { id: f.id }, data: target.old });
      await tx.editLog.create({ data: { tableName: 'drawing_files', recordId: f.id, fieldName: 'drawing_no', oldValue: JSON.stringify({ drawingNo: f.drawingNo, revision: f.revision, sheet: f.sheet }), newValue: JSON.stringify({ ...target.old, rule: 'AI link undone' }), ...auditUser(user) } });
    });
    return;
  }
  if (f.status === 'SUPERSEDED') return;
  await prisma.$transaction(async (tx) => {
    await tx.drawingFile.update({ where: { id: f.id }, data: { status: 'SUPERSEDED' } });
    await tx.editLog.create({ data: { tableName: 'drawing_files', recordId: f.id, fieldName: 'status', oldValue: f.status, newValue: JSON.stringify({ status: 'SUPERSEDED', rule: 'AI link undone (split-out sheet withdrawn)', fromFileId: target.fromFileId }), ...auditUser(user) } });
  });
}

/** One AI link for the Fix screen (row key "<sourceFileId>:<drawing key>"). */
export async function aiDrawingLinkRow(rowKey: string) {
  const [idTxt, key] = rowKey.split(':');
  const src = await prisma.drawingFile.findUnique({ where: { id: Number(idTxt) || 0 }, select: { id: true, orderId: true, fileName: true, drawingNo: true } });
  const rec = await prisma.fixRecord.findFirst({ where: { listKey: AIDWG_LIST, rowKey }, orderBy: { id: 'desc' } }).catch(() => null);
  const order = src?.orderId ? await prisma.order.findUnique({ where: { id: src.orderId }, select: { id: true, poNumber: true } }) : null;
  return { src, key: key ?? '', rec, order };
}
