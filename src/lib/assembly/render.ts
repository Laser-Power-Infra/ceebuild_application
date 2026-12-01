// PDF of an item-wise assembly drawing (AD-<prefix>) and of the index sheet AD-00 (pdf-lib, A3 landscape).
// Views are the tagged boxes of the client's approved sheets: either the vector page clipped to the box
// (full-quality copy) or a JPEG / PNG crop (compressed copy, image sources). Puja 01-12-2026, message 8.

import { PDFDocument, StandardFonts, clip, endPath, popGraphicsState, pushGraphicsState, rectangle, rgb, type PDFEmbeddedPage, type PDFImage } from 'pdf-lib';
import { A3_LANDSCAPE, GREY, LIGHT, MM, RED, Sheet } from '@/lib/fabdrawing/primitives';
import { comparePartNo, type AdLine, type Disclaimer } from './core';

const [W, H] = A3_LANDSCAPE;
const M = 10;
const RW = 112;
const RX = W - M - RW - 2;
const LX = M + 3;
const LW = RX - LX - 4;
const PALE_RED = rgb(1, 0.92, 0.92);

export type AdViewSource =
  | { kind: 'pdf'; srcKey: string; pageIndex: number; box: { x: number; y: number; w: number; h: number } }
  | { kind: 'jpg' | 'png'; bytes: Uint8Array };

export interface AdView {
  title: string;
  caption: string;
  source: AdViewSource;
}

export interface AdHeader {
  drawingNo: string;
  revision: string;
  date: string;
  title: string;
  company: string;
  client: string | null;
  poNumber: string | null;
  docketNo: string | null;
  basis: string;
  preparedBy: string;
  revNote: string | null;
  /** "COMPRESSED COPY" etc. */
  copyNote?: string | null;
}

export interface AdModel extends AdHeader {
  prefix: string;
  views: AdView[];
  lines: AdLine[];
  /** Part nos excluded from supply (disclaimer hold). */
  held: string[];
  disclaimers: Disclaimer[];
  notes: string[];
}

export interface AdIndexRow {
  drawingNo: string;
  revision: string;
  title: string;
  sheets: number;
  parts: number;
  weightKg: number;
  disclaimers: number;
}

export interface AdIndexModel extends AdHeader {
  rows: AdIndexRow[];
  bomKg: number;
  totalKg: number;
  diffKg: number;
  ok: boolean;
  /** BOM lines in no AD (no prefix / prefix not tagged). */
  unassigned: { partNo: string; description: string | null; weightKg: number }[];
  notes: string[];
}

const fmt = (n: number | null | undefined, d = 3) => (n === null || n === undefined ? '' : n.toLocaleString('en-IN', { minimumFractionDigits: d, maximumFractionDigits: d }));

async function fonts(doc: PDFDocument) {
  return { font: await doc.embedFont(StandardFonts.Helvetica), bold: await doc.embedFont(StandardFonts.HelveticaBold) };
}

/** Border, client approval box, title block (with logo), revision / basis lines. */
function frame(s: Sheet, h: AdHeader, sheetNo: number, total: number, logo: PDFImage | null) {
  s.rect(M, M, W - 2 * M, H - 2 * M, { w: 0.6 });
  s.line(RX - 2, M, RX - 2, H - M, { w: 0.4 });
  const x = RX;
  const w = RW;
  // Client approval box (blank for the client).
  const ay = 100;
  const ah = 50;
  s.rect(x, ay, w, ah, { w: 0.5 });
  s.rect(x, ay + ah - 6, w, 6, { fill: LIGHT, w: 0.3 });
  s.text('CLIENT APPROVAL (to be filled by the client)', x + 2, ay + ah - 4.3, { size: 7, bold: true, maxWidth: w - 4 });
  const rows = ['Approved [  ]    Approved with comments [  ]    Not approved [  ]', 'Approval ref. no.:', 'Name / designation:', 'Signature & seal:', 'Date:', 'Comments:'];
  let yy = ay + ah - 6;
  const rh = (ah - 6) / rows.length;
  for (const t of rows) {
    yy -= rh;
    s.line(x, yy, x + w, yy, { w: 0.15 });
    s.text(t, x + 2, yy + rh * 0.3, { size: 6.8, maxWidth: w - 4 });
  }
  // Title block.
  const ty = M + 2;
  const th = ay - 2 - ty;
  s.rect(x, ty, w, th, { w: 0.5 });
  let ly = ty + th;
  // Logo + company.
  ly -= 13;
  s.line(x, ly, x + w, ly, { w: 0.2 });
  if (logo) {
    const lh = 10;
    const lw = Math.min(30, (logo.width / logo.height) * lh);
    s.page.drawImage(logo, { x: (x + 2) * MM, y: (ly + 1.5) * MM, width: lw * MM, height: lh * MM });
    s.text(h.company.toUpperCase(), x + lw + 5, ly + 5, { size: 9, bold: true, maxWidth: w - lw - 7 });
  } else s.text(h.company.toUpperCase(), x + 2, ly + 5, { size: 10, bold: true, maxWidth: w - 4 });
  const lines: [string, number, boolean][] = [
    [`Client: ${h.client ?? '–'}`, 7, false],
    [`PO: ${h.poNumber ?? '–'}   ·   Docket: ${h.docketNo ?? '–'}`, 7, false],
    [h.title, 8.5, true],
  ];
  const lh = 6.2;
  for (const [t, size, bold] of lines) {
    ly -= lh;
    s.line(x, ly, x + w, ly, { w: 0.2 });
    s.text(t, x + 2, ly + lh * 0.3, { size, bold, maxWidth: w - 4 });
  }
  ly -= 8;
  s.line(x, ly, x + w, ly, { w: 0.2 });
  const c = [0, 60, 74, 96, w];
  c.slice(1, -1).forEach((cx) => s.line(x + cx, ly, x + cx, ly + 8, { w: 0.2 }));
  s.text('Drawing no.', x + 1.5, ly + 5.8, { size: 5, color: GREY });
  s.text(h.drawingNo, x + 1.5, ly + 1.6, { size: 7.5, bold: true, maxWidth: 57 });
  s.text('Rev', x + 61.5, ly + 5.8, { size: 5, color: GREY });
  s.text(h.revision, x + 61.5, ly + 1.6, { size: 8, bold: true });
  s.text('Date', x + 75.5, ly + 5.8, { size: 5, color: GREY });
  s.text(h.date, x + 75.5, ly + 1.6, { size: 7 });
  s.text('Sheet', x + 97.5, ly + 5.8, { size: 5, color: GREY });
  s.text(`${sheetNo} of ${total}`, x + 97.5, ly + 1.6, { size: 7 });
  ly -= 8;
  s.line(x, ly, x + w, ly, { w: 0.2 });
  s.line(x + w / 2, ly, x + w / 2, ly + 8, { w: 0.2 });
  s.text('Prepared (Ceebuild)', x + 1.5, ly + 5.8, { size: 5, color: GREY });
  s.text(h.preparedBy, x + 1.5, ly + 1.6, { size: 7, maxWidth: w / 2 - 3 });
  s.text('Checked / approved (Ceebuild)', x + w / 2 + 1.5, ly + 5.8, { size: 5, color: GREY });
  for (const t of [`${h.revision}: ${h.revNote ?? 'first issue for approval'}`, `Basis: ${h.basis}`, h.copyNote ?? 'Not to scale – all dimensions in mm.']) {
    if (ly - 5 < ty) break;
    ly -= 5;
    s.text(t, x + 2, ly + 1.4, { size: 6.2, maxWidth: w - 4, color: t === h.copyNote ? RED : undefined });
  }
}

/** Notes + red DISCLAIMER boxes in the right column (above the approval box); returns the y reached. */
function notesAndDisclaimers(s: Sheet, notes: string[], disclaimers: Disclaimer[]) {
  let y = H - M - 6;
  const floor = 156;
  if (disclaimers.length) {
    for (const [i, d] of disclaimers.entries()) {
      if (y - 14 < floor) {
        s.text(`+ ${disclaimers.length - i} more disclaimer(s) – see the part list`, RX, y - 3, { size: 6.5, bold: true, color: RED, maxWidth: RW });
        y -= 6;
        break;
      }
      const top = y;
      const textY = s.para(d.text, RX + 2, y - 8, RW - 4, { size: 6.3, color: RED });
      const bottom = textY + 1;
      s.rect(RX, bottom, RW, top - bottom, { w: 0.8, stroke: RED });
      s.text('DISCLAIMER', RX + 2, top - 4.2, { size: 7.5, bold: true, color: RED });
      y = bottom - 2;
    }
  }
  if (y - 10 < floor) return;
  s.text('NOTES', RX, y - 3, { size: 8.5, bold: true });
  y -= 7.5;
  for (const [i, n] of notes.entries()) {
    if (y < floor + 3) break;
    y = s.para(`${i + 1}. ${n}`, RX, y, RW, { size: 6.4, indent: 3.5 }) - 0.6;
  }
}

type Embedded = { kind: 'pdf'; page: PDFEmbeddedPage } | { kind: 'img'; img: PDFImage };

async function embedView(doc: PDFDocument, v: AdView, srcDocs: Map<string, PDFDocument>, cache: Map<string, PDFEmbeddedPage>): Promise<Embedded | null> {
  const src = v.source;
  if (src.kind === 'pdf') {
    const key = `${src.srcKey}#${src.pageIndex}`;
    let emb = cache.get(key);
    if (!emb) {
      const sd = srcDocs.get(src.srcKey);
      if (!sd) return null;
      const page = sd.getPage(src.pageIndex);
      const cb = page.getCropBox();
      emb = await doc.embedPage(page, { left: cb.x, bottom: cb.y, right: cb.x + cb.width, top: cb.y + cb.height });
      cache.set(key, emb);
    }
    return { kind: 'pdf', page: emb };
  }
  const img = src.kind === 'png' ? await doc.embedPng(src.bytes) : await doc.embedJpg(src.bytes);
  return { kind: 'img', img };
}

/** Draw a view into the target rectangle (mm), keeping its aspect; returns the drawn rectangle. */
function drawView(s: Sheet, v: AdView, e: Embedded, tx: number, ty: number, tw: number, th: number) {
  const T = { x: tx * MM, y: ty * MM, w: tw * MM, h: th * MM };
  if (e.kind === 'img') {
    const sc = Math.min(T.w / e.img.width, T.h / e.img.height);
    const dw = e.img.width * sc;
    const dh = e.img.height * sc;
    const ox = T.x + (T.w - dw) / 2;
    const oy = T.y + (T.h - dh) / 2;
    s.page.drawImage(e.img, { x: ox, y: oy, width: dw, height: dh });
    s.page.drawRectangle({ x: ox, y: oy, width: dw, height: dh, borderWidth: 0.4, borderColor: GREY });
    return;
  }
  const b = (v.source as Extract<AdViewSource, { kind: 'pdf' }>).box;
  const PW = e.page.width;
  const PH = e.page.height;
  const rw = b.w * PW;
  const rh = b.h * PH;
  const sc = Math.min(T.w / rw, T.h / rh);
  const dw = rw * sc;
  const dh = rh * sc;
  const ox = T.x + (T.w - dw) / 2;
  const oy = T.y + (T.h - dh) / 2;
  const px = b.x * PW;
  const py = (1 - b.y - b.h) * PH;
  s.page.pushOperators(pushGraphicsState(), rectangle(ox, oy, dw, dh), clip(), endPath());
  s.page.drawPage(e.page, { x: ox - px * sc, y: oy - py * sc, width: PW * sc, height: PH * sc });
  s.page.pushOperators(popGraphicsState());
  s.page.drawRectangle({ x: ox, y: oy, width: dw, height: dh, borderWidth: 0.4, borderColor: GREY });
}

const PART_COLS = [
  { title: 'Part No', w: 24 },
  { title: 'Description', w: 86 },
  { title: 'Section', w: 34 },
  { title: 'Length mm', w: 20, align: 'right' as const },
  { title: 'Qty', w: 16, align: 'right' as const },
  { title: 'Unit wt kg', w: 22, align: 'right' as const },
  { title: 'Total kg', w: 24, align: 'right' as const },
  { title: 'Remark', w: 54 },
];
const ROW_H = 5.2;

type PartRow = { cells: string[]; bold?: boolean; fill?: ReturnType<typeof rgb> };

function partRows(m: AdModel): { rows: PartRow[]; steelKg: number; heldKg: number } {
  const held = new Set(m.held.map((x) => x.toUpperCase()));
  const viewOnly = m.disclaimers.filter((d) => d.kind === 'VIEW_NOT_BOM');
  const steel = m.lines.filter((l) => !l.boughtOut).sort((a, b) => comparePartNo(a.partNo, b.partNo));
  const bo = m.lines.filter((l) => l.boughtOut).sort((a, b) => comparePartNo(a.partNo, b.partNo));
  const row = (l: AdLine): PartRow => {
    const h = held.has(l.partNo.toUpperCase());
    return {
      cells: [l.partNo, l.description ?? '', l.section ?? '', l.lengthMm ? String(l.lengthMm) : '', l.totalQty === null ? '' : String(l.totalQty), fmt(l.unitWtKg), fmt(l.totalWtKg), h ? 'DISCLAIMER – excluded from supply until client confirms' : ''],
      fill: h ? PALE_RED : undefined,
    };
  };
  const rows: PartRow[] = [{ cells: ['STRUCTURAL PARTS'], bold: true, fill: LIGHT }, ...steel.map(row)];
  if (bo.length) rows.push({ cells: ['FASTENERS / BOUGHT-OUT / JUNCTION BOXES'], bold: true, fill: LIGHT }, ...bo.map(row));
  if (viewOnly.length) {
    rows.push({ cells: ['DISCLAIMER – SHOWN IN THE VIEWS, NOT IN THE BOM (not in supply until the client confirms in writing)'], bold: true, fill: PALE_RED });
    for (const d of viewOnly) rows.push({ cells: [d.partNo, 'Shown in the approved drawing view', '', '', '', '', '', 'DISCLAIMER – not in BOM / supply'], fill: PALE_RED });
  }
  const steelKg = m.lines.reduce((s, l) => s + (l.totalWtKg ?? 0), 0);
  const heldKg = m.lines.filter((l) => held.has(l.partNo.toUpperCase())).reduce((s, l) => s + (l.totalWtKg ?? 0), 0);
  return { rows, steelKg, heldKg };
}

const VIEW_TOP = H - M - 4;
const VIEW_BOTTOM = M + 12;
const ROWS_PER_SHEET = Math.floor((VIEW_TOP - 12 - VIEW_BOTTOM - 20) / ROW_H);

/** Sheets an AD will have: one per view + part list sheets. */
export function adSheetCount(views: number, partRowsCount: number) {
  return Math.max(1, views) + Math.max(1, Math.ceil(partRowsCount / ROWS_PER_SHEET));
}

/**
 * The assembly drawing: one sheet per tagged view (largest fit), then the part list (Part No against
 * every item, fasteners, red DISCLAIMER rows, totals). Every sheet has the notes / disclaimers column,
 * the client approval box and the title block with the logo.
 */
export async function renderAssemblyDrawingPdf(m: AdModel, srcPdfs: Map<string, Uint8Array>, logoPng: Uint8Array | null): Promise<{ bytes: Uint8Array; sheets: number; steelKg: number; heldKg: number }> {
  const doc = await PDFDocument.create();
  const { font, bold } = await fonts(doc);
  const logo = logoPng ? await doc.embedPng(logoPng).catch(() => null) : null;
  doc.setTitle(`${m.drawingNo} ${m.revision} – ${m.title}`);
  doc.setCreator('Ceebuild dashboard – item-wise assembly drawing');
  const srcDocs = new Map<string, PDFDocument>();
  for (const [k, bytes] of srcPdfs) srcDocs.set(k, await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false }));
  const cache = new Map<string, PDFEmbeddedPage>();
  const { rows, steelKg, heldKg } = partRows(m);
  const chunks: PartRow[][] = [];
  for (let i = 0; i < rows.length; i += ROWS_PER_SHEET) chunks.push(rows.slice(i, i + ROWS_PER_SHEET));
  if (!chunks.length) chunks.push([]);
  const viewSheets = Math.max(1, m.views.length);
  const total = viewSheets + chunks.length;
  let n = 0;
  const newSheet = () => {
    n++;
    const s = new Sheet(doc.addPage([W * MM, H * MM]), font, bold);
    frame(s, m, n, total, logo);
    notesAndDisclaimers(s, m.notes, m.disclaimers);
    return s;
  };
  if (!m.views.length) {
    const s = newSheet();
    s.text('No view tagged for this assembly yet – tag its boxes on the approved sheets.', LX + LW / 2, H / 2, { size: 12, bold: true, color: RED, align: 'center' });
  }
  for (const [i, v] of m.views.entries()) {
    const s = newSheet();
    s.text(`VIEW ${i + 1} of ${m.views.length}: ${v.title}`, LX, VIEW_TOP - 4, { size: 10, bold: true, maxWidth: LW });
    s.text(v.caption, LX, VIEW_TOP - 9, { size: 6.8, color: GREY, maxWidth: LW });
    const e = await embedView(doc, v, srcDocs, cache);
    if (e) drawView(s, v, e, LX, VIEW_BOTTOM, LW, VIEW_TOP - 12 - VIEW_BOTTOM);
    else s.text('Source sheet not available.', LX + LW / 2, H / 2, { size: 11, color: RED, align: 'center' });
  }
  for (const [ci, chunk] of chunks.entries()) {
    const s = newSheet();
    s.text(`PART LIST – ${m.title}${chunks.length > 1 ? ` (${ci + 1} of ${chunks.length})` : ''}`, LX, VIEW_TOP - 4, { size: 10, bold: true, maxWidth: LW });
    let y = s.table(LX, VIEW_TOP - 8, PART_COLS, chunk, ROW_H, 6.8);
    if (ci === chunks.length - 1) {
      y -= 6;
      s.text(`Total weight of this assembly (BOM): ${fmt(steelKg)} kg`, LX, y, { size: 8.5, bold: true });
      if (heldKg > 0) s.text(`of which excluded from supply (disclaimer, until client confirms): ${fmt(heldKg)} kg`, LX, y - 5, { size: 7.5, bold: true, color: RED });
    }
  }
  return { bytes: await doc.save({ useObjectStreams: true }), sheets: total, steelKg, heldKg };
}

/** AD-00 index: every AD with its weight; total must equal the BOM weight (red mismatch box otherwise). */
export async function renderAdIndexPdf(m: AdIndexModel, logoPng: Uint8Array | null): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const { font, bold } = await fonts(doc);
  const logo = logoPng ? await doc.embedPng(logoPng).catch(() => null) : null;
  doc.setTitle(`${m.drawingNo} ${m.revision} – index of assembly drawings`);
  const s = new Sheet(doc.addPage([W * MM, H * MM]), font, bold);
  frame(s, m, 1, 1, logo);
  const disc: Disclaimer[] = m.ok
    ? []
    : [{ partNo: '', kind: 'BOM_NOT_VIEW', pieceId: null, text: `WEIGHT MISMATCH: total of the assembly drawings ${fmt(m.totalKg)} kg vs BOM ${fmt(m.bomKg)} kg (difference ${fmt(m.diffKg)} kg). Check the lines not in any assembly drawing.` }];
  notesAndDisclaimers(s, m.notes, disc);
  s.text('INDEX OF ITEM-WISE ASSEMBLY DRAWINGS', LX, VIEW_TOP - 4, { size: 11, bold: true });
  const cols = [
    { title: 'Drawing no.', w: 62 },
    { title: 'Rev', w: 12 },
    { title: 'Title', w: 104 },
    { title: 'Sheets', w: 16, align: 'right' as const },
    { title: 'Parts', w: 16, align: 'right' as const },
    { title: 'Weight kg', w: 32, align: 'right' as const },
    { title: 'Disclaimers', w: 26, align: 'right' as const },
  ];
  const rows: PartRow[] = m.rows.map((r) => ({ cells: [r.drawingNo, r.revision, r.title, String(r.sheets), String(r.parts), fmt(r.weightKg), r.disclaimers ? String(r.disclaimers) : ''], fill: r.disclaimers ? PALE_RED : undefined }));
  rows.push({ cells: ['TOTAL (assembly drawings)', '', '', '', String(m.rows.reduce((a, r) => a + r.parts, 0)), fmt(m.totalKg), ''], bold: true, fill: LIGHT });
  rows.push({ cells: ['BOM weight (order BOM)', '', '', '', '', fmt(m.bomKg), ''], bold: true });
  rows.push({ cells: [m.ok ? 'Difference – OK' : 'Difference – MISMATCH', '', '', '', '', fmt(m.diffKg), ''], bold: true, fill: m.ok ? undefined : PALE_RED });
  let y = s.table(LX, VIEW_TOP - 9, cols, rows, 6, 7.5);
  if (m.unassigned.length) {
    y -= 8;
    s.text(`BOM LINES NOT IN ANY ASSEMBLY DRAWING (${m.unassigned.length}) – tag their views / set their assembly`, LX, y, { size: 8.5, bold: true, color: RED });
    const max = Math.floor((y - 6 - VIEW_BOTTOM) / 5);
    const list = m.unassigned.slice(0, Math.max(0, max));
    y = s.table(LX, y - 3, [{ title: 'Part No / mark', w: 40 }, { title: 'Description', w: 160 }, { title: 'Weight kg', w: 30, align: 'right' }], list.map((u) => ({ cells: [u.partNo, u.description ?? '', fmt(u.weightKg)] })), 5, 6.8);
    if (m.unassigned.length > list.length) s.text(`… and ${m.unassigned.length - list.length} more`, LX, y - 4, { size: 7, color: RED });
  }
  return doc.save({ useObjectStreams: true });
}
