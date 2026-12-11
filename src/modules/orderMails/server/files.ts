import 'server-only';
import { createHash } from 'crypto';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { numSetting } from '@/lib/orderExec/settings';
import { execSettings } from '@/modules/orderExec/server/common';
import { orderMcEntries } from '@/modules/orders/server/mfgClearance';
import { isMcText } from '@/lib/orders/mfgClearance';
import { recordedMcKeys } from '@/lib/orders/mcRelease';
import { cmpRev, drawingKey, norm, parseDrawingFileName } from '@/lib/drawingmap/mapping';
import { classifyMailFile, MAIL_FILE_KINDS, orderDocKindOf, type MailFileKind } from '@/lib/orders/mailSync';
import { syncTableReady } from './sync';

// Attachments of an order's linked mail threads (rule 232, Puja 11-12-2026). Every file is classified by rules (file
// name, PO / MC no., mail subject / text – src/lib/orders/mailSync.ts classifyMailFile); only a file the rules cannot
// decide goes to the AI (one lite reading per file hash, cached in acc_ai_cache, at most ORDER_MAIL_FILE_AI_MAX per run).
// Filed once on the order documents (folder by kind: PO, MC, drawings / GTP, BOM, correspondence) with the Drive link;
// a file already on the order (same Drive file, same hash, same drawing no. + rev) is a DUPLICATE and never stored twice.
// An approved drawing goes the existing way (order document DRAWING -> approved drawing file, older revision of the same
// drawing superseded) and, when its drawing no. is known, into the Approved Drawing Library with the mail date and sender;
// then the BOM revision check runs (bomRevision.ts).

const sql = Prisma.sql;
const AI_PURPOSE = 'order_mail_file_kind';
const AI_MAX_BYTES = 15 * 1024 * 1024;
const SYSTEM = 'system: order mail files';

export interface FileRunResult {
  orderId: number;
  threads: number;
  filed: { file: string; kind: MailFileKind; basis: string }[];
  duplicate: number;
  skipped: number;
  failed: { file: string; reason: string }[];
  aiUsed: number;
  revisionChecks: string[];
  note?: string;
}

type Ctx = { aiLeft: number };

async function aiKind(d: { data: Buffer; mimeType: string; fileName: string }, hash: string, mail: { subject: string | null }, ctx: Ctx): Promise<{ kind: MailFileKind; basis: string } | null> {
  if (ctx.aiLeft <= 0 || d.data.length > AI_MAX_BYTES || !/pdf|image\//i.test(d.mimeType)) return null;
  const { aiPausedNow } = await import('@/lib/ai/guard');
  if (await aiPausedNow()) return null;
  const { accountsAiJson } = await import('@/lib/accounts/ai');
  const r = await accountsAiJson<{ kind?: string; reason?: string }>({
    purpose: AI_PURPOSE,
    hash,
    lite: true,
    guardPurpose: 'order_mail_n8n',
    files: [{ mimeType: d.mimeType.split(';')[0], data: d.data, name: d.fileName }],
    prompt: `This file came attached to a customer mail to CEEBUILD COMPANY (galvanised steel structures) with the subject "${mail.subject ?? ''}". Which ONE kind of document is it? PO = customer purchase order / work order / amendment; MC = manufacturing clearance (permission to start manufacturing); APPROVED_DRAWING = a drawing marked approved by the customer / utility; DRAWING = a drawing with no approval shown; GTP = guaranteed technical particulars; BOM = bill of materials / cutting list; OTHER = anything else. Answer the kind and a short reason (what on the page shows it). Never guess: OTHER when unsure.`,
    schema: { type: 'OBJECT', properties: { kind: { type: 'STRING', enum: MAIL_FILE_KINDS }, reason: { type: 'STRING' } }, required: ['kind'] },
    maxOutputTokens: 300,
  }).catch((e) => {
    console.warn(`[order mail files] AI kind of ${d.fileName}: ${(e as Error).message}`);
    return null;
  });
  if (!r) return null;
  if (!r.cached) ctx.aiLeft--;
  const kind = String(r.data?.kind ?? '').toUpperCase() as MailFileKind;
  if (!MAIL_FILE_KINDS.includes(kind)) return null;
  return { kind, basis: `AI reading${r.cached ? ' (cached)' : ''}: ${String(r.data?.reason ?? '').slice(0, 200) || kind}` };
}

async function record(orderId: number, threadId: string, f: { name: string; driveId: string | null; link: string | null }, x: { kind: string; basis: string | null; status: string; hash?: string | null; docId?: number | null; drawingFileId?: number | null; libraryId?: number | null; note?: string | null; mailDate: Date | null; sender: string | null; by: string }) {
  await prisma.$executeRaw(sql`
    INSERT INTO order_mail_files (order_id, thread_id, file_name, drive_id, link, kind, basis, file_hash, order_document_id, drawing_file_id, approved_drawing_id, status, note, mail_date, sender, created_by_name)
    VALUES (${orderId}, ${threadId}, ${f.name.slice(0, 255)}, ${f.driveId}, ${f.link}, ${x.kind}, ${x.basis?.slice(0, 500) ?? null}, ${x.hash ?? null}, ${x.docId ?? null}, ${x.drawingFileId ?? null}, ${x.libraryId ?? null}, ${x.status}, ${x.note?.slice(0, 1000) ?? null}, ${x.mailDate}, ${x.sender?.slice(0, 300) ?? null}, ${x.by})
    ON CONFLICT (order_id, thread_id, file_name) DO UPDATE SET kind = EXCLUDED.kind, basis = EXCLUDED.basis, file_hash = coalesce(EXCLUDED.file_hash, order_mail_files.file_hash),
      order_document_id = coalesce(EXCLUDED.order_document_id, order_mail_files.order_document_id), drawing_file_id = coalesce(EXCLUDED.drawing_file_id, order_mail_files.drawing_file_id),
      approved_drawing_id = coalesce(EXCLUDED.approved_drawing_id, order_mail_files.approved_drawing_id), status = EXCLUDED.status, note = EXCLUDED.note, updated_at = now()`);
}

const mailDateOf = (v: string | null | undefined) => {
  const d = v ? new Date(String(v).replace(' ', 'T')) : null;
  return d && !Number.isNaN(d.getTime()) ? d : null;
};

/**
 * File the attachments of an order's linked threads (`threadIds`, else every thread with a mail newer than its last
 * filing). Never throws for one file: a failed download / store is FAILED and retried on the next run.
 */
export async function fileThreadAttachments(orderId: number, threadIds?: string[], opts: { by?: string; ctx?: Ctx } = {}): Promise<FileRunResult> {
  const out: FileRunResult = { orderId, threads: 0, filed: [], duplicate: 0, skipped: 0, failed: [], aiUsed: 0, revisionChecks: [] };
  if (!(await syncTableReady('order_mail_files'))) return { ...out, note: 'migration 20261219100000_order_mail_sync not applied – attachments not filed yet' };
  const { getMailThread, mailDbConfigured } = await import('@/lib/mailDb');
  if (!mailDbConfigured()) return { ...out, note: 'mail archive not configured (MAIL_API_URL)' };
  const by = opts.by ?? SYSTEM;
  const ctx: Ctx = opts.ctx ?? { aiLeft: Math.max(1, numSetting(await execSettings(), 'ORDER_MAIL_FILE_AI_MAX')) };
  const aiStart = ctx.aiLeft;
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    select: { id: true, poNumber: true, state: true, endClient: true, client: true, project: true, docket: { select: { utility: true } }, poLines: { select: { description: true }, orderBy: { lineNo: 'asc' }, take: 1 } },
  });
  if (!order) return { ...out, note: 'order not found' };
  const threads = await prisma.$queryRaw<{ thread_id: string }[]>(
    threadIds?.length
      ? sql`SELECT thread_id FROM order_mail_threads WHERE order_id = ${orderId} AND NOT removed AND thread_id IN (${Prisma.join(threadIds)})`
      : sql`SELECT thread_id FROM order_mail_threads WHERE order_id = ${orderId} AND NOT removed AND (files_checked_at IS NULL OR last_date IS NULL OR last_date > files_checked_at)`,
  );
  if (!threads.length) return out;
  const mcNow = (await orderMcEntries([orderId]).catch(() => null))?.get(orderId) ?? null;
  const mcNos = (mcNow ?? []).map((e: { mcNo: string | null }) => e.mcNo).filter((x: string | null): x is string => !!x);
  // Rule 244: the MCs before filing – an attachment filed as a new MC releases the indent + production order.
  const mcBefore = mcNow ? recordedMcKeys(mcNow) : null;
  const done = new Set(
    (await prisma.$queryRaw<{ thread_id: string; file_name: string; status: string }[]>(sql`SELECT thread_id, file_name, status FROM order_mail_files WHERE order_id = ${orderId}`))
      .filter((r) => r.status !== 'FAILED')
      .map((r) => `${r.thread_id}|${r.file_name}`),
  );
  const have = await prisma.$queryRaw<{ source_ref: string | null; drive_url: string | null; file_hash: string | null }[]>(sql`SELECT source_ref, drive_url, file_hash FROM order_documents WHERE order_id = ${orderId}`).catch(() => []);
  const haveRef = new Set(have.flatMap((h) => [h.source_ref, h.drive_url].filter((x): x is string => !!x)));
  const haveHash = new Set(have.map((h) => h.file_hash).filter((x): x is string => !!x));
  const known = await (await import('@/modules/drawingmap/server/titleRules')).knownDrawingNosFor(orderId).catch(() => [] as string[]);
  const drawingsFiled: { docId: number; threadId: string; kind: MailFileKind; mailDate: Date | null; sender: string | null; fileName: string; hash: string }[] = [];
  const toRead: { id: number; fileName: string; kind: MailFileKind }[] = [];
  const { driveDownload } = await import('@/lib/mailbox');
  const { archiveFile } = await import('@/lib/s3');
  for (const { thread_id: threadId } of threads) {
    const th = await getMailThread(threadId).catch(() => null);
    if (!th) continue;
    out.threads++;
    const mailDate = mailDateOf(th.date);
    for (const f of th.files) {
      if (!f.name || done.has(`${threadId}|${f.name.slice(0, 255)}`)) continue;
      const base = { name: f.name, driveId: f.driveId ?? null, link: f.link ?? null };
      let cls = classifyMailFile(f.name, { subject: th.subject, text: th.text, poNumber: order.poNumber, mcNos });
      if (cls?.kind === 'SKIP') {
        out.skipped++;
        await record(orderId, threadId, base, { kind: 'SKIP', basis: cls.basis, status: 'SKIPPED', mailDate, sender: th.sender, by });
        continue;
      }
      if (!f.driveId) {
        out.skipped++;
        await record(orderId, threadId, base, { kind: cls?.kind ?? 'OTHER', basis: cls?.basis ?? null, status: 'SKIPPED', note: 'no Drive copy of the attachment in the mail archive – upload it on the order', mailDate, sender: th.sender, by });
        continue;
      }
      if (haveRef.has(`drive:${f.driveId}`) || (f.link && haveRef.has(f.link))) {
        out.duplicate++;
        await record(orderId, threadId, base, { kind: cls?.kind ?? 'OTHER', basis: cls?.basis ?? null, status: 'DUPLICATE', note: 'the same Drive file is already on the order', mailDate, sender: th.sender, by });
        continue;
      }
      try {
        const d = await driveDownload(f.driveId);
        const hash = createHash('sha256').update(d.data).digest('hex');
        if (haveHash.has(hash)) {
          out.duplicate++;
          await record(orderId, threadId, base, { kind: cls?.kind ?? 'OTHER', basis: cls?.basis ?? null, status: 'DUPLICATE', hash, note: 'the same file (hash) is already on the order', mailDate, sender: th.sender, by });
          continue;
        }
        if (!cls) cls = await aiKind(d, hash, { subject: th.subject }, ctx);
        if (!cls) cls = { kind: 'OTHER', basis: 'rules could not decide; AI not asked (limit for this run / paused / not a PDF) – filed under correspondence' };
        // Drawings: never a second copy of the same drawing no. + revision (+ sheet) on the order.
        if (cls.kind === 'APPROVED_DRAWING' || cls.kind === 'DRAWING' || cls.kind === 'GTP') {
          const p = parseDrawingFileName(f.name, known);
          if (p.drawingNo) {
            const rows = await prisma.drawingFile.findMany({ where: { orderId, kind: { in: ['APPROVED', 'GTP'] } }, select: { id: true, drawingNo: true, revision: true, sheet: true } });
            const dup = rows.find((r) => drawingKey(r.drawingNo) === drawingKey(p.drawingNo) && cmpRev(r.revision, p.revision ?? '0') === 0 && norm(r.sheet) === norm(p.sheet));
            if (dup) {
              out.duplicate++;
              await record(orderId, threadId, base, { kind: cls.kind, basis: cls.basis, status: 'DUPLICATE', hash, drawingFileId: dup.id, note: `drawing ${p.drawingNo} rev ${p.revision ?? '0'} already on the order`, mailDate, sender: th.sender, by });
              continue;
            }
          }
        }
        const kindDir = cls.kind.toLowerCase().replace('_', '-');
        const key = await archiveFile(`order-docs/mail/${kindDir}`, d.fileName.slice(0, 200) || f.name, d.data, d.mimeType);
        if (!key) {
          out.failed.push({ file: f.name, reason: 'file storage not configured' });
          await record(orderId, threadId, base, { kind: cls.kind, basis: cls.basis, status: 'FAILED', hash, note: 'file storage not configured', mailDate, sender: th.sender, by });
          continue;
        }
        const docKind = orderDocKindOf(cls.kind);
        const doc = await prisma.orderDocument.create({ data: { orderId, kind: docKind, fileName: f.name.slice(0, 255), s3Key: key, mimeType: d.mimeType, sizeBytes: d.data.length, source: 'MAILBOX', gmailMessageId: `thread:${threadId}`, uploadedByName: by } });
        await prisma.$executeRaw(sql`UPDATE order_documents SET drive_url = ${f.link || null}, source_ref = ${`drive:${f.driveId}`}, file_hash = ${hash} WHERE id = ${doc.id}`).catch(() => undefined);
        await prisma.editLog.create({
          data: {
            tableName: 'order_documents',
            recordId: doc.id,
            fieldName: 'ALL_FIELDS',
            oldValue: 'NONE (New Record)',
            newValue: JSON.stringify({ kind: docKind, mailKind: cls.kind, file: f.name, basis: cls.basis, thread: threadId, mailDate: th.date, sender: th.sender, drive: f.link }).slice(0, 5000),
            userId: null,
            userName: by,
          },
        });
        haveRef.add(`drive:${f.driveId}`);
        haveHash.add(hash);
        out.filed.push({ file: f.name, kind: cls.kind, basis: cls.basis });
        await record(orderId, threadId, base, { kind: cls.kind, basis: cls.basis, status: 'FILED', hash, docId: doc.id, mailDate, sender: th.sender, by });
        if (docKind === 'DRAWING') drawingsFiled.push({ docId: doc.id, threadId, kind: cls.kind, mailDate, sender: th.sender, fileName: f.name, hash });
        if (docKind === 'DRAWING' || docKind === 'BOM') toRead.push({ id: doc.id, fileName: f.name, kind: cls.kind });
      } catch (e) {
        const reason = (e as Error).message.slice(0, 300);
        out.failed.push({ file: f.name, reason });
        await record(orderId, threadId, base, { kind: cls?.kind ?? 'OTHER', basis: cls?.basis ?? null, status: 'FAILED', note: reason, mailDate, sender: th.sender, by }).catch(() => undefined);
      }
    }
    await prisma.$executeRaw(sql`UPDATE order_mail_threads SET files_checked_at = now() WHERE order_id = ${orderId} AND thread_id = ${threadId}`).catch(() => undefined);
  }
  out.aiUsed = aiStart - ctx.aiLeft;
  if (drawingsFiled.length) await afterDrawingsFiled(order, drawingsFiled, by, out);
  if (out.filed.length) {
    // New PO / MC / drawing on the order: the BOM -> indent job continues (hold rules apply; Puja 05-12-2026).
    await import('@/modules/poIntake/server/job')
      .then(({ continueOrderJob }) => continueOrderJob(orderId, 'mail attachments filed'))
      .catch(() => undefined);
    if (out.filed.some((f) => f.kind === 'MC' || isMcText(f.file))) (await import('@/modules/orders/server/mcRelease')).mcArrivedLater(orderId, mcBefore, by, 'MC filed from an order mail');
  }
  // Rule 242 (Puja 11-12-2026): approved drawings / drawings / GTP / BOM filed from the mail are read on arrival (no switch).
  if (toRead.length) {
    const { readAllOnArrival } = await import('@/modules/drawingCapture/server/autoReadHook');
    readAllOnArrival(toRead.map((d) => ({ kind: 'ORDER_DOCUMENT' as const, documentId: d.id, why: `${d.kind.toLowerCase().replace('_', ' ')} ${d.fileName} filed from the order mail` })));
  }
  return out;
}

type OrderFacts = { id: number; poNumber: string; state: string | null; endClient: string | null; client: string | null; project: string | null; docket: { utility: string | null } | null; poLines: { description: string }[] };

/** Approved drawing files made from the new documents; library rows (known drawing no.); BOM revision check. */
async function afterDrawingsFiled(order: OrderFacts, filed: { docId: number; threadId: string; kind: MailFileKind; mailDate: Date | null; sender: string | null; fileName: string; hash: string }[], by: string, out: FileRunResult) {
  const { syncOrderDocuments } = await import('@/modules/drawingmap/server/files');
  await syncOrderDocuments(order.id, null).catch((e) => out.failed.push({ file: 'approved drawing files', reason: (e as Error).message.slice(0, 200) }));
  const { ensureLibraryRow } = await import('@/modules/drawingmap/server/approvedLink');
  const { isFileNameFallback } = await import('@/lib/drawingmap/titleLink');
  const known = await (await import('@/modules/drawingmap/server/titleRules')).knownDrawingNosFor(order.id).catch(() => [] as string[]);
  const keys = new Set(known.map(drawingKey));
  const { checkBomRevision } = await import('./bomRevision');
  for (const f of filed) {
    const df = await prisma.drawingFile.findUnique({ where: { orderDocumentId: f.docId } });
    if (!df) continue;
    let libraryId: number | null = null;
    // Approved Drawing Library: only an approved drawing whose no. is read from its name (never a file-name fallback row).
    if (f.kind === 'APPROVED_DRAWING' && df.kind === 'APPROVED' && !isFileNameFallback(df, keys)) {
      const lib = await prisma
        .$transaction((tx) =>
          ensureLibraryRow(
            tx,
            {
              drawingNo: df.drawingNo,
              revision: df.revision,
              utility: order.docket?.utility || order.endClient || order.client || 'Client',
              state: order.state,
              itemType: order.poLines[0]?.description?.slice(0, 200) || `PO ${order.poNumber}`,
              remarks: `From mail ${f.mailDate ? f.mailDate.toISOString().slice(0, 10) : '(date not read)'} – ${f.sender ?? 'sender not read'} (Gmail thread ${f.threadId}), file ${f.fileName}, order PO ${order.poNumber} (rule 232)`,
            },
            { userId: null, userName: by },
          ),
        )
        .catch((e) => {
          out.failed.push({ file: f.fileName, reason: `library row: ${(e as Error).message.slice(0, 200)}` });
          return null;
        });
      libraryId = lib?.id ?? null;
      if (lib?.id) await prisma.drawingFile.update({ where: { id: df.id }, data: { approvedDrawingId: df.approvedDrawingId ?? lib.id } }).catch(() => undefined);
    }
    await prisma.$executeRaw(sql`UPDATE order_mail_files SET drawing_file_id = ${df.id}, approved_drawing_id = ${libraryId} WHERE order_document_id = ${f.docId}`).catch(() => undefined);
    if (f.kind === 'APPROVED_DRAWING' && df.kind === 'APPROVED') {
      const r = await checkBomRevision(order.id, df.id, { threadId: f.threadId, mailDate: f.mailDate, sender: f.sender, orderDocumentId: f.docId, approvedDrawingId: libraryId, fileHash: f.hash }).catch((e) => ({ status: 'FAILED', note: (e as Error).message }));
      if (r) out.revisionChecks.push(`${df.drawingNo} rev ${df.revision}: ${r.status}${r.note ? ` – ${r.note}` : ''}`);
    }
  }
}

/** The job's part: every open order with threads not filed since their last mail (AI budget shared by the run). */
export async function fileAttachmentsAll(): Promise<{ orders: number; filed: number; duplicate: number; failed: number; aiUsed: number; revisionChecks: string[]; note?: string }> {
  if (!(await syncTableReady('order_mail_files'))) return { orders: 0, filed: 0, duplicate: 0, failed: 0, aiUsed: 0, revisionChecks: [], note: 'migration 20261219100000_order_mail_sync not applied' };
  const rows = await prisma.$queryRaw<{ order_id: number }[]>(sql`
    SELECT DISTINCT t.order_id FROM order_mail_threads t JOIN orders o ON o.id = t.order_id
    WHERE NOT t.removed AND o.cancel_status IS NULL AND (t.files_checked_at IS NULL OR t.last_date IS NULL OR t.last_date > t.files_checked_at)
    ORDER BY t.order_id LIMIT 40`);
  const ctx: Ctx = { aiLeft: Math.max(1, numSetting(await execSettings(), 'ORDER_MAIL_FILE_AI_MAX')) };
  const sum = { orders: rows.length, filed: 0, duplicate: 0, failed: 0, aiUsed: 0, revisionChecks: [] as string[] };
  for (const r of rows) {
    const x = await fileThreadAttachments(r.order_id, undefined, { ctx }).catch((e) => ({ filed: [], duplicate: 0, failed: [{ file: '–', reason: (e as Error).message }], aiUsed: 0, revisionChecks: [] }) as unknown as FileRunResult);
    sum.filed += x.filed.length;
    sum.duplicate += x.duplicate;
    sum.failed += x.failed.length;
    sum.aiUsed += x.aiUsed;
    sum.revisionChecks.push(...x.revisionChecks.map((c) => `#${r.order_id} ${c}`));
  }
  return sum;
}

/** The order's mail attachments as filed (order page / reports). */
export async function orderMailFiles(orderId: number) {
  if (!(await syncTableReady('order_mail_files'))) return [];
  return prisma.$queryRaw<{ id: number; thread_id: string; file_name: string; kind: string; basis: string | null; status: string; note: string | null; order_document_id: number | null; mail_date: Date | null; sender: string | null }[]>(
    sql`SELECT id, thread_id, file_name, kind, basis, status, note, order_document_id, mail_date, sender FROM order_mail_files WHERE order_id = ${orderId} ORDER BY id DESC LIMIT 300`,
  );
}
