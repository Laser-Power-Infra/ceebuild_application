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
import { clientLabel, projectRef } from '@/lib/orders/clientRef';
import { drawingKey, norm } from '@/lib/drawingmap/mapping';
import { approvedByLetter } from '@/lib/drawingmap/approvedRef';
import { fabOverrideOf } from '@/lib/bom/fabOverride';
import { CLIENT_SUPPLY_TEXT } from '@/lib/bom/scope';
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
import { renderAssemblyDrawingPdf, type AdView } from '@/lib/assembly/render';
import {
  AD_UNIT_KIND,
  INDEX_NOTES,
  adAction,
  adTypeOf,
  compareAdKeys,
  groupAnnex,
  indexCheck,
  indexHash,
  isDrawnAd,
  partsListHash,
  partsListModel,
  type AdType,
  type AnnexHeader,
  type AnnexIndexRow,
  type AnnexLine,
} from '@/lib/assembly/annex';
import { renderAnnexIndexPdf, renderPartsListAdPdf } from '@/lib/assembly/annexRender';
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
  // Rule 225: rows removed (not in PO scope) are not on the assembly drawings; client-supply rows stay, marked.
  return prisma.bomPiece.findMany({ where: { uploadId: upload.id, scopeRemoved: false }, orderBy: { rowNo: 'asc' } });
}
type Piece = Awaited<ReturnType<typeof currentPieces>>[number];

const isBoughtOut = (p: Piece) => {
  // Rule 225: the Bought-out <-> Fabricated switch on the BOM row wins (JB-3 post made here = a part).
  const o = fabOverrideOf(p.raw);
  if (o) return o === 'BOUGHT_OUT';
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
    // Rule 225: a client / other party supply line stays on the drawing, marked (we do not supply it).
    description: p.clientSupply ? `${CLIENT_SUPPLY_TEXT} – ${p.description ?? ''}`.replace(/ – $/, '') : p.description,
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
  /** DRAWN (views of the approved sheets) | PARTS_LIST (parts-list sheet, rule 217) | INDEX (AD-00). */
  type: AdType;
  /** Factory validation of this revision (drawing_validations unit AD), null = DRAFT. */
  validated: { by: string | null; at: string | null } | null;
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
  /** Item group IT<n> / parts-list sheet: the item label(s). */
  label: string | null;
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
  poNumber: string | null;
  /** Annexure PDF (AD-00 + ADs, latest revisions) and the same with the per-mark part drawings (rule 217). */
  annexHref: string;
  annexPartsHref: string;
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
export interface AdMeta {
  prefix?: string;
  liteFileId?: number | null;
  liteSizeBytes?: number | null;
  sheets?: number;
  weightKg?: number;
  disclaimers?: string[];
  unchecked?: string[];
  hash?: string;
  /** Rule 217: PARTS_LIST (parts-list assembly sheet, no views) | INDEX (annexure AD-00); absent = drawn AD. */
  adType?: AdType;
  /** Parts-list sheet: assembly prefix or item group IT<n> and its item label(s). */
  group?: { kind: 'PREFIX' | 'ITEM'; label: string };
  parts?: number;
  heldKg?: number;
  /** AD-00 of the annexure: BOM weight and the check. */
  bomKg?: number;
  ok?: boolean;
}

function fileView(f: FileRow, reg: Map<string, { status: string; dateSent: string | null }>, vals?: Map<string, { by: string | null; at: string | null }>): AdFileView {
  const m = (f.meta ?? {}) as AdMeta;
  return {
    type: adTypeOf(f.meta, f.itemKey),
    validated: vals?.get(`DF:${f.id}`) ?? null,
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
  const order = await prisma.order.findUnique({ where: { id: orderId }, select: { id: true, docketNo: true, poNumber: true } });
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
  const vals = await adValidations(orderId, ads.map((f) => f.id));
  const regions = sheets.flatMap((s) => s.regions);
  const prefixes = new Set<string>();
  for (const r of regions) if (r.prefix !== EXCLUDE) prefixes.add(r.prefix);
  for (const p of pieces) if (p.assemblyPrefix) prefixes.add(p.assemblyPrefix);
  // Rule 217: parts-list sheets of item groups (IT<n>) have no prefix on the BOM lines – listed from their files.
  for (const f of ads) if (f.status === 'CURRENT' && f.itemKey && f.itemKey !== `AD:${AD_INDEX}`) prefixes.add(f.itemKey.replace(/^AD:/, ''));
  const docket = order.docketNo;
  const list: PrefixView[] = [...prefixes].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).map((prefix) => {
    const mine = ads.filter((f) => f.itemKey === `AD:${prefix}`);
    const lines = pieces.filter((p) => p.assemblyPrefix === prefix);
    const cur = mine.find((f) => f.status === 'CURRENT');
    const cm = (cur?.meta ?? {}) as AdMeta;
    const pl = cur ? adTypeOf(cur.meta, cur.itemKey) === 'PARTS_LIST' : false;
    return {
      prefix,
      label: cm.group?.label ?? null,
      lines: pl && cm.parts != null ? cm.parts : lines.length,
      weightKg: pl && cm.weightKg != null ? cm.weightKg : r3(lines.reduce((s, p) => s + weightOf(p), 0)),
      views: regions.filter((r) => r.prefix === prefix).length,
      current: cur ? fileView(cur, reg, vals) : null,
      history: mine.filter((f) => f.status !== 'CURRENT').map((f) => fileView(f, reg, vals)),
      approved: approved.has(adDrawingNo(docket, prefix)),
    };
  });
  const idx = ads.filter((f) => f.itemKey === `AD:${AD_INDEX}`);
  const bomKg = r3(pieces.reduce((s, p) => s + weightOf(p), 0));
  // In assemblies: drawn ADs by their lines, parts-list sheets by their own weight (lines without a prefix included).
  const adKg = r3(list.reduce((s, p) => s + (p.prefix !== EXCLUDE && !(BOUGHT_OUT_PREFIXES as readonly string[]).includes(p.prefix) ? p.weightKg : 0), 0));
  return {
    orderId,
    docketNo: docket,
    poNumber: order.poNumber,
    annexHref: `/api/assembly/annex?order=${orderId}`,
    annexPartsHref: `/api/assembly/annex?order=${orderId}&parts=1`,
    approvedFiles: files.filter((f) => f.kind === 'APPROVED').map((f) => ({ id: f.id, drawingNo: f.drawingNo, revision: f.revision, fileName: f.fileName, mimeType: f.mimeType, href: fileLink(f.id), sizeBytes: f.sizeBytes, status: f.status })).filter((f) => f.status === 'CURRENT'),
    sheets: sheets.map((s) => ({ id: s.id, drawingFileId: s.drawingFileId, pageNo: s.pageNo, sheetLabel: s.sheetLabel, hasSnapshot: !!s.snapshotS3Key, regions: s.regions.map((r) => ({ id: r.id, prefix: r.prefix, x: num(r.x)!, y: num(r.y)!, w: num(r.w)!, h: num(r.h)!, viewTitle: r.viewTitle, itemNos: r.itemNos })) })),
    prefixes: list,
    index: idx.find((f) => f.status === 'CURRENT') ? fileView(idx.find((f) => f.status === 'CURRENT')!, reg, vals) : null,
    indexHistory: idx.filter((f) => f.status !== 'CURRENT').map((f) => fileView(f, reg, vals)),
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

/** Factory validations (unit AD) of assembly drawing files, by "DF:<id>" (newest VALIDATED wins). */
export async function adValidations(orderId: number, fileIds: number[]): Promise<Map<string, { by: string | null; at: string | null }>> {
  if (!fileIds.length) return new Map();
  const rows = await prisma.drawingValidation.findMany({
    where: { orderId, unitKind: AD_UNIT_KIND, status: 'VALIDATED', deletedAt: null, drawingRef: { in: fileIds.map((id) => `DF:${id}`) } },
    orderBy: { id: 'asc' },
    select: { drawingRef: true, validatedByName: true, validatedAt: true },
  });
  return new Map(rows.map((r) => [r.drawingRef, { by: r.validatedByName, at: r.validatedAt?.toISOString() ?? null }]));
}

/**
 * Rule 217: the order's BOM lines with what the annexure needs – item (PO item / structure / approved drawing) from the
 * drawing mapping, the mark's current part drawing (per-mark sheet; combined = reference only), the approved drawing no.
 * and whether its sheet / approval letter is on file. Read only.
 */
export async function annexLinesFor(orderId: number, piecesIn?: Piece[]): Promise<AnnexLine[]> {
  const pieces = piecesIn ?? (await currentPieces(orderId));
  if (!pieces.length) return [];
  const { loadMapping } = await import('@/modules/drawingmap/server/load');
  const { approvedRefs, partDrawingFilesFor } = await import('@/modules/drawingmap/server/approvedRefs');
  const m = await loadMapping(orderId, { sync: false });
  const rowOf = new Map(m.rows.map((r) => [r.pieceId, r]));
  const [files, refs] = await Promise.all([partDrawingFilesFor([orderId]), approvedRefs(m.rows.map((r) => r.approved?.drawingNo ?? r.approvedNo), orderId)]);
  return pieces.map((p) => {
    const r = rowOf.get(p.id);
    const mk = norm(p.markNo);
    const dmk = norm(r?.approved?.mark);
    const f = (mk ? files.get(`${orderId}|${mk}`) : undefined) ?? (dmk ? files.get(`${orderId}|${dmk}`) : undefined);
    const prod = f ? { drawingNo: f.drawingNo, revision: f.revision, ...(f.combined ? { combined: true } : {}) } : r?.production ? { drawingNo: r.production.drawingNo, revision: r.production.rev, ...(r.production.combined ? { combined: true } : {}) } : null;
    const no = r?.approved?.drawingNo ?? r?.approvedNo ?? null;
    const ref = no ? refs.get(drawingKey(no)) : undefined;
    const qty = num(p.totalQty);
    const tot = num(p.totalWtKg);
    return {
      pieceId: p.id,
      rowNo: p.rowNo,
      markNo: p.markNo,
      partNo: p.partNo,
      prefix: p.assemblyPrefix,
      text: textOf(p),
      description: p.description,
      section: p.section,
      lengthMm: p.lengthMm,
      qtyPerSet: num(p.qtyPerSet),
      sets: num(p.sets),
      totalQty: qty,
      unitWtKg: num(p.unitWtKg) ?? (tot !== null && qty ? r3(tot / qty) : null),
      totalWtKg: tot,
      boughtOut: isBoughtOut(p),
      supplyHold: p.supplyHold,
      supplyHoldReason: p.supplyHoldReason,
      itemKey: r?.itemKey ?? 'NONE',
      itemLabel: r?.itemLabel ?? 'No item',
      partDrawing: prod,
      approvedNo: no,
      approvedRev: ref?.revision ?? r?.approved?.revision ?? null,
      approvedState: !no ? null : ref?.state === 'AVAILABLE' ? 'AVAILABLE' : approvedByLetter(ref) ? 'LETTER' : 'MISSING',
      approvedLetter: ref ? [ref.letterNo, ref.letterDate].filter(Boolean).join(' dt ') || null : null,
    };
  });
}

/** Order header of the annexure sheets (party label, project, state, FOR APPROVAL from the order setting). */
export async function annexHeaderFor(orderId: number): Promise<AnnexHeader & { orderId: number }> {
  const order = await prisma.order.findUnique({ where: { id: orderId }, select: { id: true, poNumber: true, docketNo: true, client: true, state: true, project: true, endClient: true, scheme: true, poDate: true } });
  if (!order) throw new UserError('Order not found.');
  const setup = await prisma.orderSetup.findUnique({ where: { orderId }, select: { drawingsNeedClientApproval: true } });
  return { orderId, company: COMPANY, client: clientLabel(order) || order.client, poNumber: order.poNumber, docketNo: order.docketNo, project: projectRef(order), state: order.state, forApproval: setup?.drawingsNeedClientApproval !== false };
}

/**
 * Generate the assembly drawings of the order (rule 217: every assembly of every order). Prefixes whose views are tagged
 * on the client's approved sheets get the drawn AD (inputs changed since the current revision, or `force`; disclaimer
 * holds applied) – with drawn: 'missing' only those without a current drawn AD; every other assembly (prefix without
 * views, item group IT<n> of lines without a prefix) gets a parts-list assembly sheet, re-made as a new revision only
 * when its content changed. Then AD-00 (all assemblies, total vs BOM weight) when its content changed.
 */
export async function generateAssemblyDrawings(orderId: number, user: AuthUser | null, opts: { force?: boolean; prefixes?: string[]; drawn?: 'all' | 'missing' } = {}) {
  if (!s3Configured) throw new UserError('File storage (S3) is not configured on the server.');
  const order = await prisma.order.findUnique({ where: { id: orderId }, select: { id: true, poNumber: true, docketNo: true, client: true, state: true, project: true, endClient: true, scheme: true, poDate: true } });
  if (!order) throw new UserError('Order not found.');
  await autoAssignParts(orderId, user);
  const sheets = await prisma.assemblySheet.findMany({ where: { orderId }, include: { regions: { orderBy: { seq: 'asc' } } }, orderBy: [{ drawingFileId: 'asc' }, { pageNo: 'asc' }] });
  const regions = sheets.flatMap((s) => s.regions.map((r) => ({ ...r, sheet: s })));
  let pieces = await currentPieces(orderId);
  if (!pieces.length) throw new UserError('The order has no BOM yet.');
  const want = (k: string) => !opts.prefixes?.length || opts.prefixes.includes(k);
  // Drawn ADs: only where views are tagged (an assembly without views gets a parts-list sheet – rule 217).
  const tagged = [...new Set(regions.map((r) => r.prefix))].filter((p) => p !== EXCLUDE && !(BOUGHT_OUT_PREFIXES as readonly string[]).includes(p)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const currentAds = await prisma.drawingFile.findMany({ where: { orderId, kind: ASSEMBLY, status: 'CURRENT' }, orderBy: { id: 'desc' } });
  const curDrawn = new Map(currentAds.filter((f) => f.itemKey && isDrawnAd(f.meta, f.itemKey)).map((f) => [String(f.itemKey).replace(/^AD:/, ''), f]));
  const prefixes = tagged.filter(want).filter((p) => opts.drawn !== 'missing' || !curDrawn.has(p));
  // The item mapping is read only when a parts-list sheet / AD-00 can be made (not for a call for drawn ADs only).
  const needGroups = !opts.prefixes?.length || opts.prefixes.some((p) => !tagged.includes(p));
  const grouping = needGroups ? groupAnnex(await annexLinesFor(orderId, pieces), { drawn: tagged }) : groupAnnex([], { drawn: tagged });
  const listGroups = grouping.groups.filter((g) => !g.drawn && want(g.key));
  if (!prefixes.length && !listGroups.length && opts.prefixes?.length) throw new UserError('Nothing to generate for the assemblies chosen.');
  if (!tagged.length && !grouping.groups.length) throw new UserError('No assembly to draw: every BOM line is set to EXCLUDE.');

  // Source sheets.
  const srcFiles = new Map<number, SourceFile>();
  for (const fid of prefixes.length ? new Set(sheets.map((s) => s.drawingFileId)) : new Set<number>()) {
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

  const done: { prefix: string; drawingNo: string; revision: string; disclaimers: number; skipped?: string; type?: AdType }[] = [];
  const indexRows: AnnexIndexRow[] = [];
  const heldKgOf = (prefix: string) => r3(pieces.filter((p) => p.assemblyPrefix === prefix && p.supplyHold).reduce((s, p) => s + weightOf(p), 0));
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
      indexRows.push({ key: prefix, type: 'DRAWN', drawingNo, revision: current.revision, title: `${prefix} – item-wise assembly drawing`, sheets: m.sheets ?? 0, parts: lines.length, weightKg, heldKg: heldKgOf(prefix), disclaimers: discTexts.length });
      done.push({ prefix, drawingNo, revision: current.revision, disclaimers: discTexts.length, skipped: 'unchanged', type: 'DRAWN' });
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
    indexRows.push({ key: prefix, type: 'DRAWN', drawingNo, revision, title: `${prefix} – item-wise assembly drawing`, sheets: out.sheets, parts: lines.length, weightKg, heldKg: heldKgOf(prefix), disclaimers: discTexts.length });
    done.push({ prefix, drawingNo, revision, disclaimers: discTexts.length, type: 'DRAWN' });
  }
  // Drawn ADs kept as they are (drawn: 'missing'): their row from the current revision (weight as drawn – a BOM change
  // since then shows as a weight mismatch on AD-00 until the drawn AD is regenerated).
  for (const prefix of tagged.filter(want).filter((p) => !prefixes.includes(p))) {
    const f = curDrawn.get(prefix);
    if (!f) continue;
    const m = (f.meta ?? {}) as AdMeta;
    const lines = pieces.filter((p) => p.assemblyPrefix === prefix);
    indexRows.push({ key: prefix, type: 'DRAWN', drawingNo: f.drawingNo, revision: f.revision, title: `${prefix} – item-wise assembly drawing`, sheets: m.sheets ?? 0, parts: lines.length, weightKg: m.weightKg ?? r3(lines.reduce((s, p) => s + weightOf(p), 0)), heldKg: heldKgOf(prefix), disclaimers: m.disclaimers?.length ?? 0 });
    done.push({ prefix, drawingNo: f.drawingNo, revision: f.revision, disclaimers: m.disclaimers?.length ?? 0, skipped: 'drawn AD kept', type: 'DRAWN' });
  }

  // Parts-list assembly sheets (rule 217): assemblies without tagged views and item groups – tables and text only.
  const ah = await annexHeaderFor(orderId);
  for (const g of listGroups) {
    const drawingNo = adDrawingNo(order.docketNo, g.key);
    const itemKey = `AD:${g.key}`;
    const existing = await prisma.drawingFile.findMany({ where: { orderId, itemKey, kind: ASSEMBLY }, orderBy: { id: 'desc' } });
    const current = existing.find((f) => f.status === 'CURRENT') ?? null;
    const base = partsListModel(g, { ...ah, drawingNo, revision: '', date: '', preparedBy: '', revNote: null }, grouping.how);
    const hash = partsListHash(base);
    const held = [...base.parts, ...base.boughtOut].filter((r) => r.held).map((r) => `${r.partNo || r.mark}: DISCLAIMER – excluded from supply until the client confirms in writing`);
    const act = adAction(false, current, hash, opts.force);
    if (act === 'UNCHANGED' && current) {
      const m = (current.meta ?? {}) as AdMeta;
      indexRows.push({ key: g.key, type: 'PARTS_LIST', drawingNo, revision: current.revision, title: base.title.replace(/^ASSEMBLY |^ITEM /, '') + (g.label ? ` (${g.label})` : ''), sheets: m.sheets ?? 1, parts: g.lines.length, weightKg: base.orderKg, heldKg: base.heldKg, disclaimers: held.length });
      done.push({ prefix: g.key, drawingNo, revision: current.revision, disclaimers: held.length, skipped: 'unchanged', type: 'PARTS_LIST' });
      continue;
    }
    const sentRevs = (await prisma.approvalRegister.findMany({ where: { orderId, docType: 'AD', docNo: drawingNo }, select: { rev: true } })).map((r) => r.rev);
    const revision = nextAdRevision([...existing.map((f) => f.revision), ...sentRevs]);
    const wasDrawn = current ? adTypeOf(current.meta, current.itemKey) === 'DRAWN' : false;
    const model = { ...base, revision, date: header.date, preparedBy: header.preparedBy, revNote: current ? `supersedes ${current.revision}${wasDrawn ? ' (no views tagged now)' : ' – BOM / part drawings / approved drawing changed'}` : null };
    const out = await renderPartsListAdPdf(model);
    const meta: AdMeta = { prefix: g.key, adType: 'PARTS_LIST', group: { kind: g.kind, label: g.label }, sheets: out.sheets, weightKg: base.orderKg, heldKg: base.heldKg, parts: g.lines.length, disclaimers: held, unchecked: [], hash };
    const row = await storeFile(orderId, ASSEMBLY, itemKey, drawingNo, revision, `${drawingNo.replace(/[\\/]/g, '_')}_${revision}.pdf`, out.bytes, meta, user);
    await audit(user, 'drawing_files', row.id, 'ALL_FIELDS', 'NONE (New Record)', { kind: ASSEMBLY, adType: 'PARTS_LIST', drawingNo, revision, group: g.key, groupKind: g.kind, lines: g.lines.length, weightKg: base.orderKg, heldKg: base.heldKg, supersedes: current ? `${current.revision} (file #${current.id})` : null, sizeBytes: out.bytes.length });
    await supersede(orderId, itemKey, row.id, revision, user);
    // A drawn AD's compressed copy goes with it.
    const oldLite = await prisma.drawingFile.findMany({ where: { orderId, itemKey, kind: ASSEMBLY_LITE, status: 'CURRENT' } });
    for (const o of oldLite) await prisma.drawingFile.update({ where: { id: o.id }, data: { status: 'SUPERSEDED', supersededById: row.id } });
    indexRows.push({ key: g.key, type: 'PARTS_LIST', drawingNo, revision, title: base.title.replace(/^ASSEMBLY |^ITEM /, '') + (g.label ? ` (${g.label})` : ''), sheets: out.sheets, parts: g.lines.length, weightKg: base.orderKg, heldKg: base.heldKg, disclaimers: held.length });
    done.push({ prefix: g.key, drawingNo, revision, disclaimers: held.length, type: 'PARTS_LIST' });
  }

  // AD-00 index of the annexure: every assembly (drawn + parts-list), total vs BOM weight; re-made when its content changed.
  if (!opts.prefixes?.length) {
    // Parts-list sheets of groups that no longer exist (their lines got an assembly / views were tagged) are withdrawn.
    const live = new Set([...tagged, ...grouping.groups.map((g) => g.key)]);
    for (const f of currentAds) {
      const k = String(f.itemKey ?? '').replace(/^AD:/, '');
      if (!k || k === AD_INDEX || live.has(k) || adTypeOf(f.meta, f.itemKey) !== 'PARTS_LIST') continue;
      await prisma.drawingFile.update({ where: { id: f.id }, data: { status: 'SUPERSEDED' } });
      await audit(user, 'drawing_files', f.id, 'status', `CURRENT (${f.revision})`, `SUPERSEDED – withdrawn: no BOM line in assembly ${k} any more`);
      await setStatusBySource(`drawing_file:${f.id}`, 'Superseded', {}, user);
    }
    const rows = indexRows.sort((a, b) => compareAdKeys(a.key, b.key));
    const bomKg = r3(pieces.reduce((s, p) => s + weightOf(p), 0));
    const w = indexCheck(rows, bomKg);
    const unassigned = grouping.excluded.map((l) => ({ partNo: l.partNo ?? l.markNo ?? `row ${l.rowNo}`, description: l.description, weightKg: l.totalWtKg ?? 0 }));
    const idxBase = { ...ah, rows, bomKg: w.bomKg, totalKg: w.total, diffKg: w.diff, ok: w.ok, unassigned, notes: INDEX_NOTES };
    const hash = indexHash(idxBase);
    const idxKey = `AD:${AD_INDEX}`;
    const idxExisting = await prisma.drawingFile.findMany({ where: { orderId, itemKey: idxKey, kind: ASSEMBLY }, orderBy: { id: 'desc' } });
    const curIdx = idxExisting.find((f) => f.status === 'CURRENT');
    let index: { drawingNo: string; revision: string; ok: boolean; totalKg: number; bomKg: number; diffKg: number; skipped?: string } | null = null;
    const drawingNo = adDrawingNo(order.docketNo, AD_INDEX);
    if (curIdx && !opts.force && ((curIdx.meta ?? {}) as AdMeta).hash === hash) {
      index = { drawingNo, revision: curIdx.revision, ok: w.ok, totalKg: w.total, bomKg: w.bomKg, diffKg: w.diff, skipped: 'unchanged' };
    } else {
      const idxSent = (await prisma.approvalRegister.findMany({ where: { orderId, docType: 'AD', docNo: drawingNo }, select: { rev: true } })).map((r) => r.rev);
      const revision = nextAdRevision([...idxExisting.map((f) => f.revision), ...idxSent]);
      const out = await renderAnnexIndexPdf({ ...idxBase, drawingNo, revision, date: header.date, preparedBy: header.preparedBy, revNote: curIdx ? `supersedes ${curIdx.revision}` : null });
      const meta: AdMeta = { prefix: AD_INDEX, adType: 'INDEX', sheets: out.sheets, weightKg: w.total, bomKg: w.bomKg, ok: w.ok, parts: rows.reduce((s, r) => s + r.parts, 0), disclaimers: w.ok ? [] : [`Weight mismatch: ADs ${w.total} kg vs BOM ${w.bomKg} kg (diff ${w.diff} kg)`], hash };
      const row = await storeFile(orderId, ASSEMBLY, idxKey, drawingNo, revision, `${drawingNo.replace(/[\\/]/g, '_')}_${revision}.pdf`, out.bytes, meta, user);
      await audit(user, 'drawing_files', row.id, 'ALL_FIELDS', 'NONE (New Record)', { kind: ASSEMBLY, adType: 'INDEX', drawingNo, revision, assemblies: rows.length, totalKg: w.total, bomKg: w.bomKg, diffKg: w.diff, ok: w.ok });
      await supersede(orderId, idxKey, row.id, revision, user);
      index = { drawingNo, revision, ok: w.ok, totalKg: w.total, bomKg: w.bomKg, diffKg: w.diff };
    }
    return { drawings: done, index, problems: grouping.problems };
  }
  return { drawings: done, index: null, problems: grouping.problems };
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
        title: `${m.prefix === AD_INDEX ? 'Index of assembly drawings' : `Assembly drawing ${m.prefix}${m.adType === 'PARTS_LIST' ? ' (parts-list sheet)' : ''}`}`,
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
 * Only drawn ADs (views of the client's approved sheets) gate: a parts-list sheet (rule 217) is made FROM the part
 * drawings and never holds them.
 */
export async function partDrawingGate(orderId: number): Promise<{ allowed: (pieceId: number) => boolean; blocked: string[] } | null> {
  const ads = await prisma.drawingFile.findMany({ where: { orderId, kind: ASSEMBLY, status: 'CURRENT' }, select: { itemKey: true, drawingNo: true, meta: true } });
  const prefixAds = ads.filter((a) => a.itemKey && a.itemKey !== `AD:${AD_INDEX}` && isDrawnAd(a.meta, a.itemKey));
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
