import 'server-only';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { PDFDocument } from 'pdf-lib';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { archiveFile, getObject, putObject, s3Configured } from '@/lib/s3';
import { fileLink } from '@/lib/drawingmap/links';
import { clientLabel } from '@/lib/orders/clientRef';
import {
  AD_INDEX,
  BOUGHT_OUT_PREFIXES,
  EXCLUDE,
  adDrawingNo,
  cleanPrefix,
  comparePartNo,
  disclaimersFor,
  nextAdRevision,
  parseItemList,
  partNoOf,
  prefixOfMark,
  suggestPrefix,
  weightCheck,
  type AdLine,
  type Disclaimer,
} from '@/lib/assembly/core';
import { renderAdIndexPdf, renderAssemblyDrawingPdf, type AdIndexRow, type AdView } from '@/lib/assembly/render';
import { approvedAdDocNos, logSent, setStatusBySource } from '@/modules/approvals/server/register';

// Item-wise assembly drawings (Puja Agarwal, mail 01-12-2026, message 8). The user tags boxes on the
// client's approved sheets (drawing_files kind APPROVED of the order); one AD per prefix is generated
// (drawing_files kind ASSEMBLY, compressed copy kind ASSEMBLY_LITE, item_key "AD:<prefix>") plus the
// index AD-00. Part no. (prefix + approved item no.) is stored on the BOM lines. Disclaimers hold lines
// out of supply until the client confirms. A new revision supersedes the older one (and its register
// entries). Files in S3, opened through /api/drawings/open?id= (Drive upload not available).

export const ASSEMBLY = 'ASSEMBLY';
export const ASSEMBLY_LITE = 'ASSEMBLY_LITE';
const COMPANY = 'Ceebuild Company Pvt. Ltd.';
const LITE_TARGET = 3 * 1024 * 1024;
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const num = (d: Prisma.Decimal | null | undefined) => (d === null || d === undefined ? null : d.toNumber());
const t = (v: unknown, max = 300) => String(v ?? '').trim().slice(0, max) || null;
const dmy = (d: Date) => {
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', day: '2-digit', month: '2-digit', year: 'numeric' }).formatToParts(d);
  const g = (k: string) => p.find((x) => x.type === k)?.value ?? '';
  return `${g('day')}-${g('month')}-${g('year')}`;
};

async function audit(user: AuthUser | null, table: string, id: number, field: string, oldValue: unknown, newValue: unknown, tx: Prisma.TransactionClient | typeof prisma = prisma) {
  const s = (v: unknown) => (v === null || v === undefined ? null : typeof v === 'string' ? v : JSON.stringify(v));
  await tx.editLog.create({ data: { tableName: table, recordId: id, fieldName: field, oldValue: s(oldValue), newValue: s(newValue), ...(user ? auditUser(user) : { userName: 'system' }) } });
}

let logoCache: Uint8Array | null | undefined;
function logo(): Uint8Array | null {
  if (logoCache === undefined) {
    try {
      logoCache = new Uint8Array(fs.readFileSync(path.join(process.cwd(), 'public', 'ceebuild-logo.png')));
    } catch {
      logoCache = null;
    }
  }
  return logoCache;
}

type Sharp = (input?: Buffer | Uint8Array) => {
  extract: (o: { left: number; top: number; width: number; height: number }) => ReturnType<Sharp>;
  resize: (o: { width?: number; height?: number; fit?: 'inside'; withoutEnlargement?: boolean }) => ReturnType<Sharp>;
  jpeg: (o: { quality: number; mozjpeg?: boolean }) => ReturnType<Sharp>;
  metadata: () => Promise<{ width?: number; height?: number }>;
  toBuffer: () => Promise<Buffer>;
};
/** sharp ships with Next (image optimisation); when missing, no compressed crop is made. */
async function loadSharp(): Promise<Sharp | null> {
  try {
    const m = (await import(/* webpackIgnore: true */ 'sharp' as string)) as { default?: Sharp };
    return (m.default ?? (m as unknown as Sharp)) as Sharp;
  } catch {
    return null;
  }
}

async function cropJpeg(sharp: Sharp, img: Uint8Array, box: { x: number; y: number; w: number; h: number }, maxPx: number, quality: number): Promise<Uint8Array> {
  const meta = await sharp(img).metadata();
  const W = meta.width ?? 1;
  const H = meta.height ?? 1;
  const left = Math.max(0, Math.min(W - 1, Math.round(box.x * W)));
  const top = Math.max(0, Math.min(H - 1, Math.round(box.y * H)));
  const width = Math.max(1, Math.min(W - left, Math.round(box.w * W)));
  const height = Math.max(1, Math.min(H - top, Math.round(box.h * H)));
  return new Uint8Array(await sharp(img).extract({ left, top, width, height }).resize({ width: maxPx, height: maxPx, fit: 'inside', withoutEnlargement: true }).jpeg({ quality, mozjpeg: true }).toBuffer());
}

// ------------------------------------------------------------------ BOM lines

async function currentPieces(orderId: number) {
  const upload = await prisma.bomUpload.findFirst({ where: { orderId }, orderBy: { id: 'desc' }, select: { id: true } });
  if (!upload) return [];
  return prisma.bomPiece.findMany({ where: { uploadId: upload.id }, orderBy: { rowNo: 'asc' } });
}
type Piece = Awaited<ReturnType<typeof currentPieces>>[number];

const isBoughtOut = (p: Piece) => {
  const pre = prefixOfMark(p.markNo);
  const raw = (p.raw ?? {}) as Record<string, unknown>;
  return (pre !== null && (BOUGHT_OUT_PREFIXES as readonly string[]).includes(pre)) || /BOUGHT|FASTENER|NUT|BOLT/i.test(String(raw.Category ?? '')) || (!p.section && !num(p.totalWtKg));
};
const textOf = (p: Piece) => {
  const raw = (p.raw ?? {}) as Record<string, unknown>;
  return `${p.description ?? ''} ${raw.Assembly ?? ''}`;
};
const weightOf = (p: Piece) => num(p.totalWtKg) ?? 0;

function adLine(p: Piece): AdLine {
  const qty = num(p.totalQty);
  const tot = num(p.totalWtKg);
  return {
    pieceId: p.id,
    partNo: p.partNo ?? partNoOf(p.assemblyPrefix, p.markNo) ?? String(p.markNo ?? `row ${p.rowNo}`),
    description: p.description,
    section: p.section,
    lengthMm: p.lengthMm,
    totalQty: qty,
    unitWtKg: num(p.unitWtKg) ?? (tot !== null && qty ? r3(tot / qty) : null),
    totalWtKg: tot,
    boughtOut: isBoughtOut(p),
  };
}

/**
 * Fill the assembly prefix (mark prefix, bought-out wording) and the part no. of every BOM line that
 * has none. Lines with a prefix set by hand are kept.
 */
export async function autoAssignParts(orderId: number, user: AuthUser | null) {
  const pieces = await currentPieces(orderId);
  let n = 0;
  for (const p of pieces) {
    const prefix = p.assemblyPrefix ?? suggestPrefix(p.markNo, textOf(p));
    const partNo = partNoOf(prefix, p.markNo);
    if (prefix === p.assemblyPrefix && partNo === p.partNo) continue;
    await prisma.bomPiece.update({ where: { id: p.id }, data: { assemblyPrefix: prefix, partNo } });
    await audit(user, 'bom_pieces', p.id, 'assembly_prefix / part_no', { prefix: p.assemblyPrefix, partNo: p.partNo }, { prefix, partNo, by: 'auto' });
    n++;
  }
  return { updated: n, lines: pieces.length };
}

/** Set the assembly of BOM lines by hand (bought-outs, junction boxes, marks without a prefix). */
export async function setLinesPrefix(orderId: number, pieceIdsIn: unknown, prefixIn: unknown, user: AuthUser) {
  const ids = (Array.isArray(pieceIdsIn) ? pieceIdsIn : []).map(Number).filter((n) => Number.isInteger(n) && n > 0);
  if (!ids.length) throw new UserError('Choose the BOM lines.');
  const prefix = cleanPrefix(String(prefixIn ?? '')) || null;
  const pieces = await prisma.bomPiece.findMany({ where: { id: { in: ids }, orderId } });
  await prisma.$transaction(async (tx) => {
    for (const p of pieces) {
      const partNo = partNoOf(prefix, p.markNo);
      await tx.bomPiece.update({ where: { id: p.id }, data: { assemblyPrefix: prefix, partNo } });
      await audit(user, 'bom_pieces', p.id, 'assembly_prefix / part_no', { prefix: p.assemblyPrefix, partNo: p.partNo }, { prefix, partNo }, tx);
    }
  });
  return { updated: pieces.length };
}

/** Client confirmed a disclaimer item in writing: the line is back in supply. */
export async function confirmSupply(pieceId: number, refIn: unknown, user: AuthUser) {
  const ref = t(refIn, 200);
  if (!ref) throw new UserError('Give the client\'s written confirmation (letter / mail ref.).');
  const p = await prisma.bomPiece.findUnique({ where: { id: pieceId } });
  if (!p) throw new UserError('BOM line not found.');
  await prisma.$transaction(async (tx) => {
    await tx.bomPiece.update({ where: { id: pieceId }, data: { supplyHold: false, supplyConfirmRef: ref, supplyConfirmedBy: user.name, supplyConfirmedAt: new Date() } });
    await audit(user, 'bom_pieces', pieceId, 'supply_hold', { hold: p.supplyHold, reason: p.supplyHoldReason }, { hold: false, clientConfirmation: ref });
  });
  return { id: pieceId };
}

// ------------------------------------------------------------------ sheets + regions

export interface RegionView {
  id: number;
  prefix: string;
  x: number;
  y: number;
  w: number;
  h: number;
  viewTitle: string | null;
  itemNos: string | null;
}
export interface SheetView {
  id: number;
  drawingFileId: number;
  pageNo: number;
  sheetLabel: string | null;
  hasSnapshot: boolean;
  regions: RegionView[];
}

/**
 * Save the boxes of one page of an approved sheet (replaces that page's boxes). FormData: orderId,
 * drawingFileId, pageNo, sheetLabel?, pageW?, pageH?, regions (JSON array), snapshot? (JPEG of the page
 * rendered in the browser – used for the compressed copy and rotated pages).
 */
export async function saveSheetRegions(form: FormData, user: AuthUser) {
  const orderId = Number(form.get('orderId'));
  const drawingFileId = Number(form.get('drawingFileId'));
  const pageNo = Math.max(1, Number(form.get('pageNo')) || 1);
  const file = await prisma.drawingFile.findUnique({ where: { id: drawingFileId } });
  if (!file || file.orderId !== orderId || file.kind !== 'APPROVED') throw new UserError('Choose an approved drawing of this order.');
  let regionsIn: unknown;
  try {
    regionsIn = JSON.parse(String(form.get('regions') ?? '[]'));
  } catch {
    throw new UserError('Regions could not be read.');
  }
  const regions = (Array.isArray(regionsIn) ? regionsIn : []).map((r, i) => {
    const o = (r ?? {}) as Record<string, unknown>;
    const c = (v: unknown) => Math.max(0, Math.min(1, Number(v) || 0));
    const raw = String(o.prefix ?? '').trim().toUpperCase();
    const prefix = raw === EXCLUDE ? EXCLUDE : cleanPrefix(raw);
    if (!prefix) throw new UserError(`Box ${i + 1}: give the assembly (4P, 8P, LA, LS, FB …) or EXCLUDE.`);
    const x = c(o.x);
    const y = c(o.y);
    const w = Math.min(1 - x, c(o.w));
    const h = Math.min(1 - y, c(o.h));
    if (w < 0.01 || h < 0.01) throw new UserError(`Box ${i + 1} is too small.`);
    return { prefix, x, y, w, h, viewTitle: t(o.viewTitle, 120), itemNos: t(o.itemNos, 1000), seq: i };
  });
  const snap = form.get('snapshot');
  let snapKey: string | null = null;
  let snapW: number | null = null;
  let snapH: number | null = null;
  if (snap instanceof File && snap.size > 0) {
    if (!s3Configured) throw new UserError('File storage is not configured on the server.');
    if (snap.size > 15 * 1024 * 1024) throw new UserError('The page image is too large.');
    snapKey = `assembly-sheets/order-${orderId}/file-${drawingFileId}-p${pageNo}.jpg`;
    await putObject(snapKey, Buffer.from(await snap.arrayBuffer()), 'image/jpeg');
    snapW = Number(form.get('snapW')) || null;
    snapH = Number(form.get('snapH')) || null;
  }
  const label = t(form.get('sheetLabel'), 100);
  return prisma.$transaction(async (tx) => {
    const existing = await tx.assemblySheet.findUnique({ where: { drawingFileId_pageNo: { drawingFileId, pageNo } }, include: { regions: true } });
    const sheet = existing
      ? await tx.assemblySheet.update({
          where: { id: existing.id },
          data: { sheetLabel: label ?? existing.sheetLabel, pageWPt: Number(form.get('pageW')) || existing.pageWPt, pageHPt: Number(form.get('pageH')) || existing.pageHPt, ...(snapKey ? { snapshotS3Key: snapKey, snapshotW: snapW, snapshotH: snapH } : {}) },
        })
      : await tx.assemblySheet.create({
          data: { orderId, drawingFileId, pageNo, sheetLabel: label, pageWPt: Number(form.get('pageW')) || null, pageHPt: Number(form.get('pageH')) || null, snapshotS3Key: snapKey, snapshotW: snapW, snapshotH: snapH, createdByName: user.name },
        });
    await tx.assemblyRegion.deleteMany({ where: { sheetId: sheet.id } });
    if (regions.length) await tx.assemblyRegion.createMany({ data: regions.map((r) => ({ ...r, sheetId: sheet.id, orderId, createdByName: user.name })) });
    await audit(
      user,
      'assembly_regions',
      sheet.id,
      'regions',
      existing?.regions.map((r) => `${r.prefix} [${num(r.x)},${num(r.y)},${num(r.w)},${num(r.h)}] ${r.itemNos ?? ''}`) ?? 'NONE (New Record)',
      regions.map((r) => `${r.prefix} [${r.x.toFixed(4)},${r.y.toFixed(4)},${r.w.toFixed(4)},${r.h.toFixed(4)}] ${r.itemNos ?? ''}`),
      tx,
    );
    return { sheetId: sheet.id, regions: regions.length };
  });
}

// ------------------------------------------------------------------ workspace (screen)

export interface AdFileView {
  id: number;
  drawingNo: string;
  revision: string;
  href: string;
  liteHref: string | null;
  sizeBytes: number | null;
  liteSizeBytes: number | null;
  sheets: number | null;
  weightKg: number | null;
  disclaimers: string[];
  unchecked: string[];
  createdAt: string;
  createdBy: string | null;
  register: { status: string; dateSent: string | null } | null;
}
export interface PrefixView {
  prefix: string;
  lines: number;
  weightKg: number;
  views: number;
  current: AdFileView | null;
  history: AdFileView[];
  approved: boolean;
}
export interface PartLineView {
  pieceId: number;
  markNo: string | null;
  partNo: string | null;
  prefix: string | null;
  description: string | null;
  weightKg: number;
  boughtOut: boolean;
  supplyHold: boolean;
  supplyHoldReason: string | null;
  supplyConfirmRef: string | null;
}
export interface AssemblyWorkspace {
  orderId: number;
  docketNo: string | null;
  approvedFiles: { id: number; drawingNo: string; revision: string; fileName: string; mimeType: string | null; href: string; sizeBytes: number | null }[];
  sheets: SheetView[];
  prefixes: PrefixView[];
  index: AdFileView | null;
  indexHistory: AdFileView[];
  bomKg: number;
  adKg: number;
  weightOk: boolean;
  lines: PartLineView[];
}

type FileRow = Awaited<ReturnType<typeof prisma.drawingFile.findMany>>[number];
interface AdMeta {
  prefix?: string;
  liteFileId?: number | null;
  liteSizeBytes?: number | null;
  sheets?: number;
  weightKg?: number;
  disclaimers?: string[];
  unchecked?: string[];
  hash?: string;
}

function fileView(f: FileRow, reg: Map<string, { status: string; dateSent: string | null }>): AdFileView {
  const m = (f.meta ?? {}) as AdMeta;
  return {
    id: f.id,
    drawingNo: f.drawingNo,
    revision: f.revision,
    href: fileLink(f.id),
    liteHref: m.liteFileId ? fileLink(m.liteFileId) : null,
    sizeBytes: f.sizeBytes,
    liteSizeBytes: m.liteSizeBytes ?? null,
    sheets: m.sheets ?? null,
    weightKg: m.weightKg ?? null,
    disclaimers: m.disclaimers ?? [],
    unchecked: m.unchecked ?? [],
    createdAt: f.createdAt.toISOString(),
    createdBy: f.uploadedByName,
    register: reg.get(`${f.drawingNo}|${f.revision}`) ?? null,
  };
}

export async function assemblyWorkspace(orderId: number): Promise<AssemblyWorkspace> {
  const order = await prisma.order.findUnique({ where: { id: orderId }, select: { id: true, docketNo: true } });
  if (!order) throw new UserError('Order not found.');
  const [files, sheets, pieces, regs, approved] = await Promise.all([
    prisma.drawingFile.findMany({ where: { orderId, kind: { in: ['APPROVED', ASSEMBLY] } }, orderBy: { id: 'desc' } }),
    prisma.assemblySheet.findMany({ where: { orderId }, include: { regions: { orderBy: { seq: 'asc' } } }, orderBy: [{ drawingFileId: 'asc' }, { pageNo: 'asc' }] }),
    currentPieces(orderId),
    prisma.approvalRegister.findMany({ where: { orderId, docType: 'AD' }, select: { docNo: true, rev: true, status: true, dateSent: true } }),
    approvedAdDocNos(orderId),
  ]);
  const reg = new Map(regs.map((r) => [`${r.docNo}|${r.rev}`, { status: r.status, dateSent: r.dateSent?.toISOString().slice(0, 10) ?? null }]));
  const ads = files.filter((f) => f.kind === ASSEMBLY);
  const regions = sheets.flatMap((s) => s.regions);
  const prefixes = new Set<string>();
  for (const r of regions) if (r.prefix !== EXCLUDE) prefixes.add(r.prefix);
  for (const p of pieces) if (p.assemblyPrefix) prefixes.add(p.assemblyPrefix);
  const docket = order.docketNo;
  const list: PrefixView[] = [...prefixes].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).map((prefix) => {
    const mine = ads.filter((f) => f.itemKey === `AD:${prefix}`);
    const lines = pieces.filter((p) => p.assemblyPrefix === prefix);
    const cur = mine.find((f) => f.status === 'CURRENT');
    return {
      prefix,
      lines: lines.length,
      weightKg: r3(lines.reduce((s, p) => s + weightOf(p), 0)),
      views: regions.filter((r) => r.prefix === prefix).length,
      current: cur ? fileView(cur, reg) : null,
      history: mine.filter((f) => f.status !== 'CURRENT').map((f) => fileView(f, reg)),
      approved: approved.has(adDrawingNo(docket, prefix)),
    };
  });
  const idx = ads.filter((f) => f.itemKey === `AD:${AD_INDEX}`);
  const bomKg = r3(pieces.reduce((s, p) => s + weightOf(p), 0));
  const adKg = r3(pieces.filter((p) => p.assemblyPrefix && p.assemblyPrefix !== EXCLUDE).reduce((s, p) => s + weightOf(p), 0));
  return {
    orderId,
    docketNo: docket,
    approvedFiles: files.filter((f) => f.kind === 'APPROVED').map((f) => ({ id: f.id, drawingNo: f.drawingNo, revision: f.revision, fileName: f.fileName, mimeType: f.mimeType, href: fileLink(f.id), sizeBytes: f.sizeBytes, status: f.status })).filter((f) => f.status === 'CURRENT'),
    sheets: sheets.map((s) => ({ id: s.id, drawingFileId: s.drawingFileId, pageNo: s.pageNo, sheetLabel: s.sheetLabel, hasSnapshot: !!s.snapshotS3Key, regions: s.regions.map((r) => ({ id: r.id, prefix: r.prefix, x: num(r.x)!, y: num(r.y)!, w: num(r.w)!, h: num(r.h)!, viewTitle: r.viewTitle, itemNos: r.itemNos })) })),
    prefixes: list,
    index: idx.find((f) => f.status === 'CURRENT') ? fileView(idx.find((f) => f.status === 'CURRENT')!, reg) : null,
    indexHistory: idx.filter((f) => f.status !== 'CURRENT').map((f) => fileView(f, reg)),
    bomKg,
    adKg,
    weightOk: weightCheck([adKg], bomKg).ok,
    lines: pieces
      .map((p) => ({ pieceId: p.id, markNo: p.markNo, partNo: p.partNo, prefix: p.assemblyPrefix, description: p.description, weightKg: weightOf(p), boughtOut: isBoughtOut(p), supplyHold: p.supplyHold, supplyHoldReason: p.supplyHoldReason, supplyConfirmRef: p.supplyConfirmRef }))
      .sort((a, b) => comparePartNo(a.partNo ?? a.markNo ?? '', b.partNo ?? b.markNo ?? '')),
  };
}

// ------------------------------------------------------------------ generation

interface SourceFile {
  id: number;
  s3Key: string;
  mimeType: string | null;
  fileName: string;
  bytes: Uint8Array | null;
  pdf: PDFDocument | null;
}

async function storeFile(orderId: number, kind: string, itemKey: string, drawingNo: string, revision: string, fileName: string, bytes: Uint8Array, meta: AdMeta, user: AuthUser | null) {
  const key = await archiveFile(`drawing-files/order-${orderId}/assembly`, fileName, Buffer.from(bytes), 'application/pdf');
  if (!key) throw new UserError('File storage is not configured on the server.');
  return prisma.drawingFile.create({
    data: { kind, orderId, itemKey, drawingNo, revision, fileName, s3Key: key, mimeType: 'application/pdf', sizeBytes: bytes.length, status: 'CURRENT', source: 'GENERATED', uploadedById: user?.id ?? null, uploadedByName: user?.name ?? 'system', meta: meta as Prisma.InputJsonValue },
  });
}

/** Supersede the older revisions of an AD and their register entries (lite copies: see the caller). */
async function supersede(orderId: number, itemKey: string, newId: number, revision: string, user: AuthUser | null) {
  const old = await prisma.drawingFile.findMany({ where: { orderId, itemKey, kind: ASSEMBLY, status: 'CURRENT', id: { not: newId } } });
  for (const o of old) {
    await prisma.drawingFile.update({ where: { id: o.id }, data: { status: 'SUPERSEDED', supersededById: newId } });
    await audit(user, 'drawing_files', o.id, 'status', `CURRENT (${o.revision})`, `SUPERSEDED by ${revision} (file #${newId})`);
    await setStatusBySource(`drawing_file:${o.id}`, 'Superseded', {}, user);
  }
}

/**
 * Generate the assembly drawings of the order: one per prefix whose inputs (views, lines, holds)
 * changed since its current revision (or `force`), then AD-00. Applies the disclaimer holds.
 */
export async function generateAssemblyDrawings(orderId: number, user: AuthUser | null, opts: { force?: boolean; prefixes?: string[] } = {}) {
  if (!s3Configured) throw new UserError('File storage (S3) is not configured on the server.');
  const order = await prisma.order.findUnique({ where: { id: orderId }, select: { id: true, poNumber: true, docketNo: true, client: true, state: true, project: true, endClient: true, scheme: true, poDate: true } });
  if (!order) throw new UserError('Order not found.');
  await autoAssignParts(orderId, user);
  const sheets = await prisma.assemblySheet.findMany({ where: { orderId }, include: { regions: { orderBy: { seq: 'asc' } } }, orderBy: [{ drawingFileId: 'asc' }, { pageNo: 'asc' }] });
  const regions = sheets.flatMap((s) => s.regions.map((r) => ({ ...r, sheet: s })));
  let pieces = await currentPieces(orderId);
  if (!pieces.length) throw new UserError('The order has no BOM yet.');
  const prefixes = [...new Set([...regions.map((r) => r.prefix), ...pieces.map((p) => p.assemblyPrefix).filter((x): x is string => !!x)])]
    .filter((p) => p !== EXCLUDE && !(BOUGHT_OUT_PREFIXES as readonly string[]).includes(p))
    .filter((p) => !opts.prefixes?.length || opts.prefixes.includes(p))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  if (!prefixes.length) throw new UserError('Tag boxes on the approved sheets (or set the assembly of the BOM lines) first.');

  // Source sheets.
  const srcFiles = new Map<number, SourceFile>();
  for (const fid of new Set(sheets.map((s) => s.drawingFileId))) {
    const f = await prisma.drawingFile.findUnique({ where: { id: fid } });
    if (!f) continue;
    const obj = await getObject(f.s3Key);
    const bytes = obj?.body ?? null;
    const isPdf = /pdf/i.test(f.mimeType ?? '') || /\.pdf$/i.test(f.fileName);
    srcFiles.set(fid, { id: fid, s3Key: f.s3Key, mimeType: f.mimeType, fileName: f.fileName, bytes, pdf: bytes && isPdf ? await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false }).catch(() => null) : null });
  }
  const snapshots = new Map<number, Uint8Array | null>();
  const snapshotOf = async (sheetId: number, key: string | null) => {
    if (!snapshots.has(sheetId)) snapshots.set(sheetId, key ? ((await getObject(key))?.body ?? null) : null);
    return snapshots.get(sheetId) ?? null;
  };
  const sharp = await loadSharp();
  const header = {
    company: COMPANY,
    client: clientLabel(order) || order.client,
    poNumber: order.poNumber,
    docketNo: order.docketNo,
    preparedBy: user?.name ?? 'system (auto)',
    date: dmy(new Date()),
  };
  const notes = [
    'Views are cropped from the client\'s approved drawing; dimensions, hole sizes and details as that drawing.',
    'Part No = assembly prefix + approved item no. (e.g. 4P-5); BO-n bought-out, JB-n junction box. The Part No is stamped and used for punching, production cards, inspection, packing and dispatch.',
    'Items marked DISCLAIMER are excluded from supply until the client confirms in writing.',
    'Weights are standard (IS 808 / plate formula) as the order BOM.',
    'Part drawings are released only after this assembly drawing is approved by the client.',
  ];

  const done: { prefix: string; drawingNo: string; revision: string; disclaimers: number; skipped?: string }[] = [];
  const indexRows: AdIndexRow[] = [];
  for (const prefix of prefixes) {
    const drawingNo = adDrawingNo(order.docketNo, prefix);
    const itemKey = `AD:${prefix}`;
    const myRegions = regions.filter((r) => r.prefix === prefix);
    const myPieces = pieces.filter((p) => p.assemblyPrefix === prefix);
    const lines = myPieces.map(adLine);
    const viewDefs = myRegions.map((r, i) => {
      const src = srcFiles.get(r.sheet.drawingFileId);
      const sheetName = r.sheet.sheetLabel ?? `${src?.fileName ?? 'approved drawing'}${r.sheet.pageNo > 1 || src?.pdf ? ` – page ${r.sheet.pageNo}` : ''}`;
      return { r, src, title: r.viewTitle ?? `${prefix} view ${i + 1}`, caption: `From ${sheetName}${r.itemNos ? ` · items ${r.itemNos}` : ''}` };
    });
    const { disclaimers, unchecked } = disclaimersFor(prefix, viewDefs.map((v) => ({ itemNos: v.r.itemNos, title: v.title })), lines);

    // Holds: BOM lines not in the views (unless the client has confirmed them).
    const holdIds = new Set(disclaimers.filter((d) => d.kind === 'BOM_NOT_VIEW' && d.pieceId).map((d) => d.pieceId!));
    for (const p of myPieces) {
      const want = holdIds.has(p.id) && !p.supplyConfirmRef;
      const reason = want ? `${drawingNo}: in the BOM but not shown in the approved drawing views – excluded from supply until the client confirms` : null;
      if (want !== p.supplyHold) {
        await prisma.bomPiece.update({ where: { id: p.id }, data: { supplyHold: want, supplyHoldReason: reason ?? (p.supplyHold ? `${p.supplyHoldReason ?? ''} – cleared: now shown in the views` : null) } });
        await audit(user, 'bom_pieces', p.id, 'supply_hold', p.supplyHold, { hold: want, reason: reason ?? 'shown in the views now' });
      }
    }
    pieces = await currentPieces(orderId);
    const held = pieces.filter((p) => p.assemblyPrefix === prefix && p.supplyHold).map((p) => adLine(p).partNo);
    const hash = createHash('sha256')
      .update(JSON.stringify({ v: myRegions.map((r) => [r.sheetId, num(r.x), num(r.y), num(r.w), num(r.h), r.itemNos, r.viewTitle, r.sheet.snapshotS3Key]), l: lines.map((l) => [l.partNo, l.description, l.section, l.lengthMm, l.totalQty, l.totalWtKg]), held, order: [order.poNumber, order.client] }))
      .digest('hex');
    const existing = await prisma.drawingFile.findMany({ where: { orderId, itemKey, kind: ASSEMBLY }, orderBy: { id: 'desc' } });
    const current = existing.find((f) => f.status === 'CURRENT');
    const weightKg = r3(lines.reduce((s, l) => s + (l.totalWtKg ?? 0), 0));
    const discTexts = disclaimers.map((d) => d.text);
    if (current && !opts.force && ((current.meta ?? {}) as AdMeta).hash === hash) {
      const m = (current.meta ?? {}) as AdMeta;
      indexRows.push({ drawingNo, revision: current.revision, title: `${prefix} – item-wise assembly drawing`, sheets: m.sheets ?? 0, parts: lines.length, weightKg, disclaimers: discTexts.length });
      done.push({ prefix, drawingNo, revision: current.revision, disclaimers: discTexts.length, skipped: 'unchanged' });
      continue;
    }
    // Revisions continue after the ones already sent (also those made outside the app, in the register).
    const sentRevs = (await prisma.approvalRegister.findMany({ where: { orderId, docType: 'AD', docNo: drawingNo }, select: { rev: true } })).map((r) => r.rev);
    const revision = nextAdRevision([...existing.map((f) => f.revision), ...sentRevs]);

    // Full-quality views: vector page clipped (unrotated PDF pages), else the image / page snapshot.
    const full: AdView[] = [];
    const lite: AdView[] = [];
    const srcPdfs = new Map<string, Uint8Array>();
    for (const v of viewDefs) {
      const box = { x: num(v.r.x)!, y: num(v.r.y)!, w: num(v.r.w)!, h: num(v.r.h)! };
      const snap = await snapshotOf(v.r.sheetId, v.r.sheet.snapshotS3Key);
      const src = v.src;
      const pageIndex = v.r.sheet.pageNo - 1;
      const pdfPage = src?.pdf && pageIndex < src.pdf.getPageCount() ? src.pdf.getPage(pageIndex) : null;
      const rotated = pdfPage ? pdfPage.getRotation().angle % 360 !== 0 : false;
      if (pdfPage && !rotated && src?.bytes) {
        srcPdfs.set(String(src.id), src.bytes);
        full.push({ title: v.title, caption: v.caption, source: { kind: 'pdf', srcKey: String(src.id), pageIndex, box } });
      } else if (sharp && (snap || (src?.bytes && !src.pdf))) {
        full.push({ title: v.title, caption: v.caption, source: { kind: 'jpg', bytes: await cropJpeg(sharp, (src?.bytes && !src.pdf ? src.bytes : snap)!, box, 4000, 88) } });
      }
      const liteSrc = src?.bytes && !src.pdf ? src.bytes : snap;
      if (sharp && liteSrc) lite.push({ title: v.title, caption: v.caption, source: { kind: 'jpg', bytes: await cropJpeg(sharp, liteSrc, box, 1800, 62) } });
    }
    const model = {
      ...header,
      prefix,
      drawingNo,
      revision,
      title: `ASSEMBLY ${prefix} – item-wise assembly drawing`,
      basis: `Client's approved drawing (${[...new Set(viewDefs.map((v) => v.src?.fileName).filter(Boolean))].join(', ') || 'not tagged'}) + order BOM`,
      revNote: current ? `supersedes ${current.revision}` : null,
      views: full,
      lines,
      held,
      disclaimers,
      notes: unchecked.length ? [...notes, `Item list not entered on: ${unchecked.join(', ')} – disclaimer check incomplete.`] : notes,
    };
    const out = await renderAssemblyDrawingPdf(model, srcPdfs, logo());
    // Compressed copy (< 3 MB target): JPEG crops; smaller crops if still above the target.
    let liteBytes: Uint8Array | null = null;
    if (lite.length === full.length && lite.length > 0) {
      liteBytes = (await renderAssemblyDrawingPdf({ ...model, views: lite, copyNote: 'COMPRESSED COPY – for mail / phone; the full-quality PDF is the reference.' }, new Map(), logo())).bytes;
      if (liteBytes.length > LITE_TARGET && sharp) {
        const smaller: AdView[] = [];
        for (const v of viewDefs) {
          const liteSrc = v.src?.bytes && !v.src.pdf ? v.src.bytes : await snapshotOf(v.r.sheetId, v.r.sheet.snapshotS3Key);
          if (liteSrc) smaller.push({ title: v.title, caption: v.caption, source: { kind: 'jpg', bytes: await cropJpeg(sharp, liteSrc, { x: num(v.r.x)!, y: num(v.r.y)!, w: num(v.r.w)!, h: num(v.r.h)! }, 1100, 45) } });
        }
        liteBytes = (await renderAssemblyDrawingPdf({ ...model, views: smaller, copyNote: 'COMPRESSED COPY – for mail / phone; the full-quality PDF is the reference.' }, new Map(), logo())).bytes;
      }
    }
    const base = drawingNo.replace(/[\\/]/g, '_');
    const meta: AdMeta = { prefix, sheets: out.sheets, weightKg, disclaimers: discTexts, unchecked, hash };
    let liteRow: { id: number } | null = null;
    if (liteBytes) {
      liteRow = await storeFile(orderId, ASSEMBLY_LITE, itemKey, drawingNo, revision, `${base}_${revision}_compressed.pdf`, liteBytes, meta, user);
      meta.liteFileId = liteRow.id;
      meta.liteSizeBytes = liteBytes.length;
    }
    const row = await storeFile(orderId, ASSEMBLY, itemKey, drawingNo, revision, `${base}_${revision}.pdf`, out.bytes, meta, user);
    await audit(user, 'drawing_files', row.id, 'ALL_FIELDS', 'NONE (New Record)', { kind: ASSEMBLY, drawingNo, revision, views: full.length, lines: lines.length, weightKg, disclaimers: discTexts, liteFileId: liteRow?.id ?? null, sizeBytes: out.bytes.length, liteSizeBytes: liteBytes?.length ?? null });
    await supersede(orderId, itemKey, row.id, revision, user);
    if (liteRow) {
      // The older lite copies are superseded by this revision too.
      const oldLite = await prisma.drawingFile.findMany({ where: { orderId, itemKey, kind: ASSEMBLY_LITE, status: 'CURRENT', id: { not: liteRow.id } } });
      for (const o of oldLite) await prisma.drawingFile.update({ where: { id: o.id }, data: { status: 'SUPERSEDED', supersededById: liteRow.id } });
    }
    indexRows.push({ drawingNo, revision, title: `${prefix} – item-wise assembly drawing`, sheets: out.sheets, parts: lines.length, weightKg, disclaimers: discTexts.length });
    done.push({ prefix, drawingNo, revision, disclaimers: discTexts.length });
  }

  // AD-00 index (always regenerated when an AD changed or it does not exist).
  const allPrefixes = opts.prefixes?.length ? null : prefixes;
  const changed = done.some((d) => !d.skipped);
  const idxKey = `AD:${AD_INDEX}`;
  const idxExisting = await prisma.drawingFile.findMany({ where: { orderId, itemKey: idxKey, kind: ASSEMBLY }, orderBy: { id: 'desc' } });
  let index: { drawingNo: string; revision: string; ok: boolean; totalKg: number; bomKg: number; diffKg: number } | null = null;
  if (allPrefixes && (changed || !idxExisting.some((f) => f.status === 'CURRENT') || opts.force)) {
    const bomKg = r3(pieces.reduce((s, p) => s + weightOf(p), 0));
    const w = weightCheck(indexRows.map((r) => r.weightKg), bomKg);
    const unassigned = pieces.filter((p) => !p.assemblyPrefix || !prefixes.includes(p.assemblyPrefix)).filter((p) => weightOf(p) > 0 || !isBoughtOut(p));
    const drawingNo = adDrawingNo(order.docketNo, AD_INDEX);
    const idxSent = (await prisma.approvalRegister.findMany({ where: { orderId, docType: 'AD', docNo: drawingNo }, select: { rev: true } })).map((r) => r.rev);
    const revision = nextAdRevision([...idxExisting.map((f) => f.revision), ...idxSent]);
    const bytes = await renderAdIndexPdf(
      {
        ...header,
        drawingNo,
        revision,
        title: 'INDEX – ITEM-WISE ASSEMBLY DRAWINGS',
        basis: 'Order BOM + assembly drawings AD-*',
        revNote: idxExisting.length ? `supersedes ${idxExisting[0].revision}` : null,
        rows: indexRows,
        bomKg: w.bomKg,
        totalKg: w.total,
        diffKg: w.diff,
        ok: w.ok,
        unassigned: unassigned.map((p) => ({ partNo: p.partNo ?? p.markNo ?? `row ${p.rowNo}`, description: p.description, weightKg: weightOf(p) })),
        notes: ['The total of the assembly drawings must equal the order BOM weight.', 'Each assembly drawing is approved by the client separately; part drawings are released per approved assembly.'],
      },
      logo(),
    );
    const meta: AdMeta = { prefix: AD_INDEX, sheets: 1, weightKg: w.total, disclaimers: w.ok ? [] : [`Weight mismatch: ADs ${w.total} kg vs BOM ${w.bomKg} kg (diff ${w.diff} kg)`], hash: '' };
    const row = await storeFile(orderId, ASSEMBLY, idxKey, drawingNo, revision, `${drawingNo.replace(/[\\/]/g, '_')}_${revision}.pdf`, bytes, meta, user);
    await audit(user, 'drawing_files', row.id, 'ALL_FIELDS', 'NONE (New Record)', { kind: ASSEMBLY, drawingNo, revision, totalKg: w.total, bomKg: w.bomKg, diffKg: w.diff, ok: w.ok });
    await supersede(orderId, idxKey, row.id, revision, user);
    index = { drawingNo, revision, ok: w.ok, totalKg: w.total, bomKg: w.bomKg, diffKg: w.diff };
  }
  return { drawings: done, index };
}

// ------------------------------------------------------------------ sent to the client

/**
 * Log the current ADs (all, or the given prefixes; AD-00 included) as sent to the client in the
 * approval register (date, to, cc, mail thread). The in-app links of the PDF and the compressed copy
 * are stored as the file link.
 */
export async function markAdsSent(orderId: number, input: Record<string, unknown>, user: AuthUser) {
  const date = String(input.dateSent ?? '').trim();
  const d = date ? new Date(`${date.slice(0, 10)}T00:00:00Z`) : null;
  if (!d || Number.isNaN(d.getTime())) throw new UserError('Give the date sent.');
  const to = t(input.sentTo, 500);
  if (!to) throw new UserError('Sent to whom?');
  const want = (Array.isArray(input.prefixes) ? input.prefixes : []).map((x) => String(x));
  const files = await prisma.drawingFile.findMany({ where: { orderId, kind: ASSEMBLY, status: 'CURRENT' } });
  const pick = files.filter((f) => !want.length || want.includes(String(f.itemKey ?? '').replace(/^AD:/, '')));
  if (!pick.length) throw new UserError('Generate the assembly drawings first.');
  for (const f of pick) {
    const m = (f.meta ?? {}) as AdMeta;
    await logSent(
      {
        orderId,
        docType: 'AD',
        docNo: f.drawingNo,
        rev: f.revision,
        title: `${m.prefix === AD_INDEX ? 'Index of assembly drawings' : `Assembly drawing ${m.prefix}`}`,
        sheets: m.sheets ?? null,
        dateSent: d,
        sentTo: to,
        sentCc: t(input.sentCc, 1000),
        mailThreadLink: t(input.mailThreadLink, 1000),
        fileLink: `${fileLink(f.id)}${m.liteFileId ? ` | compressed: ${fileLink(m.liteFileId)}` : ''}`,
        disclaimer: m.disclaimers?.length ? m.disclaimers.join(' | ') : null,
        source: 'APP',
        sourceRef: `drawing_file:${f.id}`,
      },
      user,
    );
  }
  return { logged: pick.length };
}

/**
 * Part-drawing gate (Puja 01-12-2026): when the order has assembly drawings, part drawings are made
 * only for lines whose AD is approved by the client. Returns null when the order has no ADs (no gate).
 */
export async function partDrawingGate(orderId: number): Promise<{ allowed: (pieceId: number) => boolean; blocked: string[] } | null> {
  const ads = await prisma.drawingFile.findMany({ where: { orderId, kind: ASSEMBLY, status: 'CURRENT' }, select: { itemKey: true, drawingNo: true } });
  const prefixAds = ads.filter((a) => a.itemKey && a.itemKey !== `AD:${AD_INDEX}`);
  if (!prefixAds.length) return null;
  const approved = await approvedAdDocNos(orderId);
  const pieces = await currentPieces(orderId);
  const ok = new Set<number>();
  const blocked = new Set<string>();
  for (const p of pieces) {
    const ad = prefixAds.find((a) => a.itemKey === `AD:${p.assemblyPrefix}`);
    if (ad && approved.has(ad.drawingNo) && !p.supplyHold) ok.add(p.id);
    else blocked.add(ad ? `${ad.drawingNo} not approved` : `${p.partNo ?? p.markNo}: no assembly drawing`);
  }
  return { allowed: (id) => ok.has(id), blocked: [...blocked] };
}

export type { Disclaimer };
export { parseItemList };
