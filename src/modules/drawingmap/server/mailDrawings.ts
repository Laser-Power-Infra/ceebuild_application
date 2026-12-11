import 'server-only';
import { createHash } from 'crypto';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { driveLinksIn } from '@/lib/registers/mailCopies';
import { drawingLinkContext, mailAttachmentIsDrawing } from '@/lib/drawingmap/mailLinks';

// Approved drawings never missed (user 05-12-2026, PO LIL/SBPDCL/RDSS/.../112): the SBPDCL-approved GTP & drawings
// (letter 2333) were shared on the order thread as a Google Drive LINK, not an attachment, so the PO intake never
// stored them. Every mapped mail thread of an open order is now read for (a) drawing / GTP attachments and (b) Drive
// links next to the words drawing / GTP / approved / approval; each file is stored once as an order document kind
// DRAWING and syncOrderDocuments turns it into the order's approved drawing (or GTP) file. Daily job
// 'drawings-from-mail'; also runs when an order's drawings are opened.

const sql = Prisma.sql;
const BY = { id: null as number | null, name: 'system: drawings from mail' };

export interface MailDrawingResult {
  orderId: number;
  threads: number;
  found: number;
  stored: { file: string; from: string }[];
  skipped: { file: string; reason: string }[];
}

export async function pullDrawingsFromMail(orderId: number, opts: { byName?: string; dryRun?: boolean } = {}): Promise<MailDrawingResult> {
  const out: MailDrawingResult = { orderId, threads: 0, found: 0, stored: [], skipped: [] };
  const byName = opts.byName ?? BY.name;
  const { getMailThread, mailDbConfigured } = await import('@/lib/mailDb');
  if (!mailDbConfigured()) return { ...out, skipped: [{ file: '–', reason: 'Mail archive not configured (MAIL_API_URL)' }] };
  const threads = await prisma.orderMailThread.findMany({ where: { orderId, removed: false }, select: { threadId: true } });
  // Files already stored for this order (by Drive id in source_ref / drive_url, or by file hash).
  const have = await prisma.$queryRaw<{ source_ref: string | null; drive_url: string | null; file_hash: string | null; file_name: string }[]>(
    sql`SELECT source_ref, drive_url, file_hash, file_name FROM order_documents WHERE order_id = ${orderId}`,
  );
  const haveRef = new Set(have.flatMap((h) => [h.source_ref, h.drive_url].filter((x): x is string => !!x)));
  const haveHash = new Set(have.map((h) => h.file_hash).filter(Boolean));
  const storedNames = have.map((h) => h.file_name);
  const order = await prisma.order.findUnique({ where: { id: orderId }, select: { poNumber: true } });
  const seen = new Set<string>();
  const storedDocs: { id: number; fileName: string }[] = [];
  for (const t of threads) {
    const th = await getMailThread(t.threadId).catch(() => null);
    if (!th) continue;
    out.threads++;
    const cands: { id: string; url: string; label: string }[] = [];
    // Puja 10-12-2026: PDFs of a mail about drawings / GA read as "PO" by their name are drawings too (never the PO copy).
    const mailText = `${th.subject ?? ''}\n${th.text}`;
    for (const f of th.files) if (f.driveId && mailAttachmentIsDrawing(f, mailText, order?.poNumber ?? null, storedNames)) cands.push({ id: f.driveId, url: f.link, label: f.name });
    const body = th.raw || th.text;
    for (const l of driveLinksIn(body)) if (drawingLinkContext(body, l.url)) cands.push({ id: l.id, url: l.url, label: `Drive link in "${th.subject ?? 'mail'}"` });
    for (const c of cands) {
      if (seen.has(c.id)) continue;
      seen.add(c.id);
      out.found++;
      const ref = `drive:${c.id}`;
      if (haveRef.has(ref) || haveRef.has(c.url)) continue;
      if (opts.dryRun) {
        out.stored.push({ file: c.label, from: `${c.label} (would be stored)` });
        continue;
      }
      try {
        const { driveDownload } = await import('@/lib/mailbox');
        const d = await driveDownload(c.id);
        const hash = createHash('sha256').update(d.data).digest('hex');
        if (haveHash.has(hash)) continue;
        if (!/pdf|image\//i.test(d.mimeType) && !/\.(pdf|png|jpe?g|tiff?)$/i.test(d.fileName)) {
          out.skipped.push({ file: d.fileName, reason: `not a drawing file (${d.mimeType})` });
          continue;
        }
        const { archiveFile } = await import('@/lib/s3');
        const key = await archiveFile('order-docs/drawings', d.fileName.slice(0, 200), d.data, d.mimeType);
        if (!key) {
          out.skipped.push({ file: d.fileName, reason: 'file storage not configured' });
          continue;
        }
        const doc = await prisma.orderDocument.create({ data: { orderId, kind: 'DRAWING', fileName: d.fileName.slice(0, 255), s3Key: key, mimeType: d.mimeType, sizeBytes: d.data.length, source: 'MAILBOX', uploadedByName: byName } });
        await prisma.$executeRaw(sql`UPDATE order_documents SET drive_url = ${c.url}, source_ref = ${ref}, file_hash = ${hash} WHERE id = ${doc.id}`);
        await prisma.editLog.create({ data: { tableName: 'order_documents', recordId: doc.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ kind: 'DRAWING', file: d.fileName, from: c.label, drive: c.url, thread: t.threadId }), userId: BY.id, userName: byName } });
        haveRef.add(ref);
        haveHash.add(hash);
        storedDocs.push({ id: doc.id, fileName: d.fileName });
        out.stored.push({ file: d.fileName, from: c.label });
      } catch (e) {
        out.skipped.push({ file: c.label, reason: (e as Error).message.slice(0, 200) });
      }
    }
  }
  if (out.stored.length && !opts.dryRun) {
    const { syncOrderDocuments } = await import('./files');
    await syncOrderDocuments(orderId, opts.byName ? ({ id: 0, username: 'maintenance', name: opts.byName, role: 'Admin' } as unknown as import('@/lib/auth/server').AuthUser) : null);
    // New drawing in: continue the order's BOM -> indent job (hold rules apply; Puja 05-12-2026). Not from a
    // maintenance run (opts.byName): the run only files the drawings.
    if (!opts.byName) {
      const { continueOrderJob } = await import('@/modules/poIntake/server/job');
      await continueOrderJob(orderId, 'drawing received by mail');
    }
    // Rule 242: every drawing / GTP stored from the mail (attachment or Drive link) is read on arrival (no switch).
    const { readAllOnArrival } = await import('@/modules/drawingCapture/server/autoReadHook');
    readAllOnArrival(storedDocs.map((d) => ({ kind: 'ORDER_DOCUMENT' as const, documentId: d.id, why: `drawing ${d.fileName} stored from the order mail / Drive link` })));
  }
  return out;
}

/** Daily job over every open order with mapped mail threads. */
export async function pullDrawingsFromMailAll() {
  const orders = await prisma.order.findMany({ where: { cancelStatus: null, mailThreads: { some: { removed: false } } }, select: { id: true, poNumber: true } });
  const rows: { po: string; stored: number; skipped: number }[] = [];
  for (const o of orders) {
    const r = await pullDrawingsFromMail(o.id).catch((e) => ({ stored: [], skipped: [{ file: '–', reason: (e as Error).message }] }) as unknown as MailDrawingResult);
    if (r.stored.length || r.skipped.length) rows.push({ po: o.poNumber, stored: r.stored.length, skipped: r.skipped.length });
  }
  return { orders: orders.length, stored: rows.reduce((t, r) => t + r.stored, 0), rows };
}
