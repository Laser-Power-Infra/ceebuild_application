import 'server-only';
import { prisma } from '@/lib/prisma';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { UserError } from '@/lib/actionResult';
import { archiveFile, s3Configured } from '@/lib/s3';
import { cmpRev, drawingKey, norm, parseDrawingFileName, parseMarks } from '@/lib/drawingmap/mapping';
import { fileLink, latestLink, setLink } from '@/lib/drawingmap/links';
import type { DrawingDocGroup, DrawingDocLink } from '../types';
import { knownDrawingNosFor, relabelByFileName } from './titleRules';
import { readOnArrival } from '@/modules/drawingCapture/server/autoReadHook';

// Drawing files (MD review 28-11, Puja's mail 9): nobody types or pastes a drawing link. A file is
// uploaded against an order (or a library drawing) or picked up from the PO mail; the app links it
// to the BOM lines by drawing no. / sheet / mark and serves it through /api/drawings/open (signed in).
// A newer revision of the same drawing + sheet supersedes the older one (kept as history).

export const KINDS = ['APPROVED', 'PRODUCTION', 'GTP'] as const;
type Kind = (typeof KINDS)[number];
/** Server action body limit is 25 MB (next.config). */
const MAX_BYTES = 24 * 1024 * 1024;
const t = (v: unknown, max = 200) => String(v ?? '').trim().slice(0, max) || null;


/** Drawing numbers a file name can be matched against: library + the order's own BOM drawing nos (Puja 07-12-2026). */
const knownDrawingNos = (orderId: number | null = null) => knownDrawingNosFor(orderId);

/**
 * Upload a drawing file. FormData: file, kind, orderId?, approvedDrawingId?, drawingNo?, basisDrawingNo?,
 * revision?, sheet?, marks?. Blank drawing no. / revision / sheet are read from the file name.
 */
export async function uploadDrawingFile(form: FormData, user: AuthUser) {
  if (!s3Configured) throw new UserError('File storage is not configured on the server.');
  const file = form.get('file');
  if (!(file instanceof File)) throw new UserError('Choose the drawing file.');
  if (file.size > MAX_BYTES) throw new UserError(`The file is ${(file.size / 1048576).toFixed(1)} MB; the limit is 24 MB (scan at 150-200 dpi).`);
  const kind = String(form.get('kind') ?? '') as Kind;
  if (!KINDS.includes(kind)) throw new UserError('Choose approved drawing, production drawing or GTP.');
  const orderId = Number(form.get('orderId')) || null;
  const approvedDrawingId = Number(form.get('approvedDrawingId')) || null;
  if (!orderId && !approvedDrawingId) throw new UserError('Upload against an order or a library drawing.');

  const lib = approvedDrawingId ? await prisma.approvedDrawing.findUnique({ where: { id: approvedDrawingId }, select: { drawingNo: true, revision: true } }) : null;
  if (approvedDrawingId && !lib) throw new UserError('Library drawing not found.');
  const parsed = parseDrawingFileName(file.name, await knownDrawingNos(orderId));
  // 11-12-2026 (approved drawing uploads showing an error): a file name without a readable drawing no. no longer
  // stops the upload – the file name is used and the drawing no. / rev is set later with "Confirm drawing no. / rev".
  const drawingNo = t(form.get('drawingNo'), 150) ?? lib?.drawingNo ?? (kind === 'GTP' ? 'GTP' : parsed.drawingNo) ?? (file.name.replace(/\.[a-z0-9]+$/i, '').trim().slice(0, 150) || null);
  if (!drawingNo) throw new UserError('Give the drawing no. (it could not be read from the file name).');
  const revision = t(form.get('revision'), 20) ?? parsed.revision ?? lib?.revision ?? '0';
  const sheet = t(form.get('sheet'), 20) ?? parsed.sheet;
  const marks = parseMarks(form.get('marks'));
  const basisDrawingNo = kind === 'PRODUCTION' ? (t(form.get('basisDrawingNo'), 150) ?? parsed.drawingNo) : null;
  if (orderId && !(await prisma.order.findUnique({ where: { id: orderId }, select: { id: true } }))) throw new UserError('Order not found.');

  const key = await archiveFile(`drawing-files/${orderId ? `order-${orderId}` : `library-${approvedDrawingId}`}`, file.name, Buffer.from(await file.arrayBuffer()), file.type);
  if (!key) throw new UserError('File storage is not configured on the server.');
  // Approved drawing master (message 7, 01-12-2026): one row per drawing no. + revision. A sheet of a
  // newer revision uploaded to a library drawing creates that revision's master row (header and BOM
  // lines carried over, letter no. / date from the upload) and supersedes the older revisions.
  let masterId = approvedDrawingId;
  if (kind === 'APPROVED' && approvedDrawingId && lib && cmpRev(revision, lib.revision) < 0) {
    masterId = await newMasterRevision(approvedDrawingId, revision, { letterNo: t(form.get('approvalLetterNo'), 200), letterDate: t(form.get('approvalDate'), 10) }, user);
  }
  const saved = await saveDrawingFile({ kind, orderId, approvedDrawingId: masterId, drawingNo, basisDrawingNo, revision, sheet, marks, fileName: file.name, s3Key: key, mimeType: file.type || null, sizeBytes: file.size, source: 'UPLOAD', orderDocumentId: null }, user);
  // 24-12-2026 (UA26Y-00011): an approved drawing uploaded with its marks also puts the drawing no. on those BOM lines
  // (lines without one only; a different no. on the line is never overwritten) – before, the lines stayed "mapping missing".
  if (kind === 'APPROVED' && orderId && marks.length) {
    const { linkMarks, whoOf } = await import('./approvedLink');
    await prisma.$transaction((tx) => linkMarks(tx, orderId, marks, drawingNo, 'UPLOAD', whoOf(user)));
  }
  // Puja 09-12-2026 (Lanarsy PO 112 annexure, 58 part drawings in one PDF): an uploaded part-drawing PDF with exactly
  // as many pages as marks typed = page n is mark n; each mark's link then opens only its own page.
  if (kind === 'PRODUCTION' && marks.length > 1 && /\.pdf$/i.test(file.name)) {
    const pages = await pdfPageCount(Buffer.from(await file.arrayBuffer()));
    if (pages === marks.length) await prisma.drawingFile.update({ where: { id: saved.id }, data: { meta: { pageMarks: marks } } });
  }
  // Rule 242 (Puja 11-12-2026): an approved drawing / GTP (order or Approved Drawing Library) is read as soon as it is
  // stored – after the response, no switch.
  if (kind !== 'PRODUCTION') readOnArrival({ kind: 'DRAWING_FILE', drawingFileId: saved.id, why: `${kind === 'GTP' ? 'GTP' : 'approved drawing'} ${file.name} uploaded by ${user.name}` });
  return saved;
}

async function pdfPageCount(bytes: Buffer): Promise<number | null> {
  try {
    const { PDFDocument } = await import('pdf-lib');
    return (await PDFDocument.load(bytes, { ignoreEncryption: true })).getPageCount();
  } catch {
    return null;
  }
}

/** New revision row of an approved drawing (copy of `fromId`), older APPROVED revisions -> SUPERSEDED. */
async function newMasterRevision(fromId: number, revision: string, ref: { letterNo: string | null; letterDate: string | null }, user: AuthUser) {
  if (ref.letterDate && !/^\d{4}-\d{2}-\d{2}$/.test(ref.letterDate)) throw new UserError('Approval date must be a date (YYYY-MM-DD).');
  return prisma.$transaction(async (tx) => {
    const d = await tx.approvedDrawing.findUnique({ where: { id: fromId }, include: { lines: true } });
    if (!d) throw new UserError('Library drawing not found.');
    const same = await tx.approvedDrawing.findUnique({ where: { drawingNo_revision: { drawingNo: d.drawingNo, revision } } });
    const row =
      same ??
      (await tx.approvedDrawing.create({
        data: {
          utility: d.utility,
          state: d.state,
          itemType: d.itemType,
          drawingNo: d.drawingNo,
          revision,
          approvalLetterNo: ref.letterNo ?? d.approvalLetterNo,
          approvalDate: ref.letterDate ? new Date(`${ref.letterDate}T00:00:00Z`) : d.approvalDate,
          status: 'APPROVED',
          approvedByName: user.name,
          approvedAt: new Date(),
          remarks: `Revision ${revision} uploaded (from rev ${d.revision})`,
          createdById: user.id,
          createdByName: user.name,
          lines: { create: d.lines.map(({ id: _id, drawingId: _d, ...l }) => l) },
        },
      }));
    const r = await tx.approvedDrawing.updateMany({ where: { drawingNo: d.drawingNo, status: 'APPROVED', id: { not: row.id } }, data: { status: 'SUPERSEDED' } });
    await tx.editLog.create({
      data: { tableName: 'approved_drawings', recordId: row.id, fieldName: same ? 'status' : 'ALL_FIELDS', oldValue: same ? same.status : 'NONE (New Record)', newValue: JSON.stringify({ drawingNo: d.drawingNo, revision, from: d.revision, letterNo: ref.letterNo, letterDate: ref.letterDate, superseded: r.count }), ...auditUser(user) },
    });
    return row.id;
  });
}

interface NewFile {
  kind: Kind;
  orderId: number | null;
  approvedDrawingId: number | null;
  drawingNo: string;
  basisDrawingNo: string | null;
  revision: string;
  sheet: string | null;
  marks: string[];
  fileName: string;
  s3Key: string;
  mimeType: string | null;
  sizeBytes: number | null;
  source: 'UPLOAD' | 'ORDER_DOCUMENT' | 'GENERATED';
  orderDocumentId: number | null;
}

/** Store the file row; supersede older revisions of the same drawing + sheet (same order / library scope). */
export async function saveDrawingFile(f: NewFile, user: AuthUser | null) {
  return prisma.$transaction(async (tx) => {
    const same = (
      await tx.drawingFile.findMany({ where: { kind: f.kind, orderId: f.orderId, status: 'CURRENT' } })
    ).filter((o) => drawingKey(o.drawingNo) === drawingKey(f.drawingNo) && norm(o.sheet) === norm(f.sheet) && (f.kind !== 'PRODUCTION' || norm(o.marks) === f.marks.join(',')));
    const newer = same.find((o) => cmpRev(o.revision, f.revision) < 0);
    const row = await tx.drawingFile.create({
      data: { ...f, marks: f.marks.length ? f.marks.join(',') : null, status: newer ? 'SUPERSEDED' : 'CURRENT', supersededById: newer?.id ?? null, uploadedById: user?.id ?? null, uploadedByName: user?.name ?? 'system' },
    });
    const superseded = newer ? [] : same;
    for (const o of superseded) {
      await tx.drawingFile.update({ where: { id: o.id }, data: { status: 'SUPERSEDED', supersededById: row.id } });
      await tx.editLog.create({
        data: { tableName: 'drawing_files', recordId: o.id, fieldName: 'status', oldValue: `CURRENT (Rev ${o.revision})`, newValue: `SUPERSEDED by Rev ${f.revision} (file #${row.id}): mapped BOM lines, part drawings and indent lines re-checked`, ...(user ? auditUser(user) : { userName: 'system' }) },
      });
    }
    await tx.editLog.create({
      data: {
        tableName: 'drawing_files',
        recordId: row.id,
        fieldName: 'ALL_FIELDS',
        oldValue: 'NONE (New Record)',
        newValue: JSON.stringify({ kind: f.kind, orderId: f.orderId, approvedDrawingId: f.approvedDrawingId, drawingNo: f.drawingNo, revision: f.revision, sheet: f.sheet, marks: f.marks, fileName: f.fileName, source: f.source, status: row.status }),
        ...(user ? auditUser(user) : { userName: 'system' }),
      },
    });
    return { id: row.id, drawingNo: f.drawingNo, revision: f.revision, sheet: f.sheet, status: row.status, superseded: superseded.length };
  });
}

/**
 * Drawings that came with the PO (order_documents kind DRAWING) become approved drawing files when
 * the file name carries a known drawing no. Runs when the mapping / PO documents are opened.
 */
export async function syncOrderDocuments(orderId: number, user: AuthUser | null = null) {
  const docs = await prisma.orderDocument.findMany({ where: { orderId, kind: 'DRAWING', s3Key: { not: null } }, select: { id: true, fileName: true, s3Key: true, mimeType: true, sizeBytes: true } });
  if (docs.length === 0) return 0;
  const done = new Set((await prisma.drawingFile.findMany({ where: { orderDocumentId: { in: docs.map((d) => d.id) } }, select: { orderDocumentId: true } })).map((d) => d.orderDocumentId));
  const todo = docs.filter((d) => !done.has(d.id));
  const known = await knownDrawingNos(orderId);
  // Rule step (Puja 07-12-2026): rows stored earlier under their file name are re-checked against the master + the
  // order's BOM drawing nos. and relabelled when the name now matches (edit_logs).
  const recheck = async () => (await relabelByFileName(orderId, user, known).catch(() => ({ relabelled: [] }))).relabelled.length;
  if (todo.length === 0) return recheck();
  let n = 0;
  for (const d of todo) {
    const p = parseDrawingFileName(d.fileName, known);
    // No known drawing no. in the name ("CEEBUILD APPROVED DRAWING.pdf"): still linked to the order as an
    // order-level approved drawing (or GTP) under its file name, so it shows with a link (30-11-2026).
    const gtp = !p.drawingNo && /\bGTP\b/i.test(d.fileName);
    const drawingNo = p.drawingNo ?? d.fileName.replace(/\.[a-z0-9]+$/i, '').slice(0, 150);
    try {
      await saveDrawingFile(
        { kind: gtp ? 'GTP' : 'APPROVED', orderId, approvedDrawingId: null, drawingNo, basisDrawingNo: null, revision: p.revision ?? '0', sheet: p.sheet, marks: [], fileName: d.fileName, s3Key: d.s3Key!, mimeType: d.mimeType, sizeBytes: d.sizeBytes, source: 'ORDER_DOCUMENT', orderDocumentId: d.id },
        user,
      );
      n++;
    } catch {
      // Unique on order_document_id: another request picked it up first.
    }
  }
  return n + (await recheck());
}

/** What /api/drawings/open serves: by file id, fab set id, or the latest revision of a drawing (+ sheet). */
export async function resolveDrawing(q: URLSearchParams): Promise<{ s3Key: string; fileName: string; fileId?: number } | null> {
  const id = Number(q.get('id'));
  if (id) {
    const f = await prisma.drawingFile.findUnique({ where: { id } });
    return f ? { s3Key: f.s3Key, fileName: f.fileName, fileId: f.id } : null;
  }
  const setId = Number(q.get('set'));
  if (setId) {
    const s = await prisma.fabDrawingSet.findUnique({ where: { id: setId } });
    return s?.s3Key ? { s3Key: s.s3Key, fileName: `${s.drawingNo.replace(/\//g, '_')}_Rev${s.rev}.pdf` } : null;
  }
  const kind = q.get('kind') ?? '';
  const no = q.get('no') ?? '';
  if (!no) return null;
  if (kind === 'FAB') {
    const sets = await prisma.fabDrawingSet.findMany({ where: { drawingNo: no, s3Key: { not: null } }, orderBy: { rev: 'desc' }, take: 1 });
    return sets[0]?.s3Key ? { s3Key: sets[0].s3Key, fileName: `${no.replace(/\//g, '_')}_Rev${sets[0].rev}.pdf` } : null;
  }
  if (!(KINDS as readonly string[]).includes(kind)) return null;
  const orderId = Number(q.get('order')) || null;
  const sheet = q.get('sheet');
  const rows = (await prisma.drawingFile.findMany({ where: { kind, status: 'CURRENT', OR: [{ orderId: null }, ...(orderId ? [{ orderId }] : [])] } })).filter(
    (f) => drawingKey(f.drawingNo) === drawingKey(no) && (!sheet || norm(f.sheet) === norm(sheet)),
  );
  rows.sort((a, b) => cmpRev(a.revision, b.revision) || (a.orderId ? -1 : 1) - (b.orderId ? -1 : 1) || norm(a.sheet).localeCompare(norm(b.sheet), undefined, { numeric: true }));
  return rows[0] ? { s3Key: rows[0].s3Key, fileName: rows[0].fileName, fileId: rows[0].id } : null;
}

// ------------------------------------------------------------------ PO documents

/**
 * "PO documents" on the PO details page (Puja's mail 9, point 3): PO copy, GTP, approved drawings
 * and production drawings, picked up by the app. Latest revisions first; superseded ones as history.
 */
export async function orderDrawingDocs(orderId: number, drawingNos: string[], itemBomIds: number[]): Promise<DrawingDocGroup[]> {
  await syncOrderDocuments(orderId).catch(() => null);
  const keys = new Set(drawingNos.map(drawingKey));
  const [docs, files, sets] = await Promise.all([
    prisma.orderDocument.findMany({ where: { orderId }, orderBy: { id: 'asc' } }),
    prisma.drawingFile.findMany({ where: { OR: [{ orderId }, { orderId: null }] }, orderBy: [{ drawingNo: 'asc' }, { id: 'desc' }] }),
    itemBomIds.length ? prisma.fabDrawingSet.findMany({ where: { itemBomId: { in: itemBomIds } }, orderBy: [{ drawingNo: 'asc' }, { rev: 'desc' }] }) : Promise.resolve([]),
  ]);
  const attach = (k: string) => `/api/attachments/${encodeURIComponent(k)}`;
  const relevant = files.filter((f) => f.orderId === orderId || keys.has(drawingKey(f.drawingNo)) || keys.has(drawingKey(f.basisDrawingNo)));
  const fileDoc = (f: (typeof files)[number]): DrawingDocLink => ({
    key: `f${f.id}`,
    title: `${f.kind === 'GTP' ? f.fileName : f.drawingNo}${f.sheet ? ` · sheet ${f.sheet}` : ''}${f.marks ? ` · marks ${f.marks}` : ''}`,
    revision: f.revision,
    superseded: f.status === 'SUPERSEDED',
    href: f.status === 'SUPERSEDED' ? fileLink(f.id) : f.kind === 'GTP' ? fileLink(f.id) : latestLink(f.kind as Kind, f.drawingNo, { sheet: f.sheet, orderId }),
    note: `${f.fileName}${f.source === 'ORDER_DOCUMENT' ? ' (from the PO mail)' : ''}${f.orderId ? '' : ' (library)'}`,
  });
  const latestSet = new Set<number>();
  const seen = new Set<string>();
  for (const s of sets) {
    if (seen.has(s.drawingNo) || s.status === 'SUPERSEDED' || !s.s3Key) continue;
    seen.add(s.drawingNo);
    latestSet.add(s.id);
  }
  const fromDrawingDocs = new Set(files.map((f) => f.orderDocumentId).filter(Boolean));
  return [
    { kind: 'PO', label: 'PO copy', docs: docs.filter((d) => d.kind === 'PO' && d.s3Key).map((d) => ({ key: `d${d.id}`, title: d.fileName, revision: null, superseded: false, href: attach(d.s3Key!), note: d.source === 'MAILBOX' ? 'from the PO mail' : null })) },
    {
      kind: 'GTP',
      label: 'GTP',
      docs: [
        ...docs.filter((d) => d.kind !== 'PO' && /\bGTP\b|guaranteed technical/i.test(d.fileName) && d.s3Key).map((d) => ({ key: `d${d.id}`, title: d.fileName, revision: null, superseded: false, href: attach(d.s3Key!), note: null })),
        ...relevant.filter((f) => f.kind === 'GTP').map(fileDoc),
      ],
    },
    {
      kind: 'APPROVED',
      label: 'Approved drawings',
      docs: [
        ...relevant.filter((f) => f.kind === 'APPROVED').map(fileDoc),
        // Client drawings attached to confirm (Puja 10-12-2026): drawing no. / revision not clear – never counted approved.
        ...relevant
          .filter((f) => f.kind === 'APPROVED_TO_CONFIRM' && f.status === 'CURRENT')
          .map((f) => ({ key: `f${f.id}`, title: `Approved drawing (to confirm) – ${f.fileName}`, revision: null, superseded: false, href: fileLink(f.id), note: 'drawing no. / revision to confirm (Confirm drawing no. / rev on the BOM / part drawings)' })),
        ...docs.filter((d) => d.kind === 'DRAWING' && d.s3Key && !fromDrawingDocs.has(d.id)).map((d) => ({ key: `d${d.id}`, title: d.fileName, revision: null, superseded: false, href: attach(d.s3Key!), note: 'drawing no. not recognised in the file name – not linked to BOM lines' })),
      ],
    },
    {
      kind: 'PRODUCTION',
      label: 'Production drawings',
      docs: [
        ...sets.filter((s) => s.s3Key).map((s) => ({
          key: `s${s.id}`,
          title: s.drawingNo,
          revision: String(s.rev),
          superseded: !latestSet.has(s.id),
          href: latestSet.has(s.id) ? latestLink('FAB', s.drawingNo) : setLink(s.id),
          note: `generated · ${s.status.toLowerCase()}`,
        })),
        ...relevant.filter((f) => f.kind === 'PRODUCTION').map(fileDoc),
      ],
    },
  ];
}
