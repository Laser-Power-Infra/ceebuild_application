// PDFs of the assembly drawing annexure (rule 217, Puja 10-12-2026): the parts-list assembly sheet (an assembly whose
// views are not tagged on the client's approved sheets – tables and text only, never a drawn view), the AD-00 index, the
// annexure cover and the status stamp printed at open / annexure time (DRAFT until validated by the factory, validated,
// awaiting the client, superseded). A3 landscape, title block in the style of the per-mark part drawings (company, PO ·
// party (project) · state, title, drawing no. / rev / date / sheet, approved drawing, prepared / validated, status,
// FOR APPROVAL). pdf-lib, standard Helvetica only.
import { PDFDocument, StandardFonts, rgb, type PDFFont } from 'pdf-lib';
import { A3_LANDSCAPE, GREY, LIGHT, MM, RED, Sheet, safeText } from '@/lib/fabdrawing/primitives';
import type { AnnexHeader, AnnexIndexModel, PartsListModel, PartsListRow } from './annex';

const [W, H] = A3_LANDSCAPE;
const M = 10;
/** Title block (same place and size as the part drawings' title block). */
const TB = { x: 250, y: M + 2, w: W - M - 2 - 250, h: 50 };
const TB_ROWS = 8;
const TB_RH = TB.h / TB_ROWS;
/** Row of the status (stamped at print). */
const STATUS_ROW = 6;
const APPROVAL_BOX = { x: 170, y: M + 2, w: 76, h: 50 };
const LX = M + 4;
const TABLE_FLOOR = TB.y + TB.h + 4;
const PALE_RED = rgb(1, 0.92, 0.92);
const GREEN = rgb(0.05, 0.45, 0.15);
const AMBER = rgb(0.75, 0.45, 0.0);

const fmt = (n: number | null | undefined, d = 3) => (n === null || n === undefined ? '' : n.toLocaleString('en-IN', { minimumFractionDigits: d, maximumFractionDigits: d }));
const fmtQ = (n: number | null | undefined) => (n === null || n === undefined ? '' : n.toLocaleString('en-IN', { maximumFractionDigits: 3 }));

interface TitleInfo extends AnnexHeader {
  title: string;
  drawingNo: string;
  revision: string;
  date: string;
  preparedBy: string;
  revNote: string | null;
  approvedLine: { text: string; red: boolean };
}

async function fonts(doc: PDFDocument) {
  return { font: await doc.embedFont(StandardFonts.Helvetica), bold: await doc.embedFont(StandardFonts.HelveticaBold) };
}

/** Border, title block (8 rows) and – FOR APPROVAL – the blank client approval box. */
function frame(s: Sheet, t: TitleInfo, sheetNo: number, total: number) {
  s.rect(M, M, W - 2 * M, H - 2 * M, { w: 0.6 });
  const { x, y, w, h } = TB;
  s.rect(x, y, w, h, { w: 0.5 });
  const party = [t.client, t.project ? `(${t.project})` : null].filter(Boolean).join(' ');
  const rows: [string, number, boolean, ReturnType<typeof rgb> | undefined][] = [
    [t.company.toUpperCase(), 10, true, undefined],
    [`PO ${t.poNumber ?? '–'}${party ? ` · ${party}` : ''}${t.state ? ` · ${t.state}` : ''}`, 7, false, undefined],
    [t.title, 8.5, true, undefined],
    [`Drg no. ${t.drawingNo}   Rev ${t.revision}   ${t.date}   Sheet ${sheetNo} of ${total}`, 7.5, true, undefined],
    [t.approvedLine.text, 7, false, t.approvedLine.red ? RED : undefined],
    [`Prepared: ${t.preparedBy} (auto)   Validated: ________   ${t.revision}: ${t.revNote ?? 'first issue'}`, 7, false, undefined],
    ['Status: DRAFT – not for issue / production until validated by the factory (Satya)', 7, true, RED],
    [t.forApproval ? `FOR APPROVAL – client approval required (docket ${t.docketNo ?? '–'})` : 'Internal drawing – no client approval needed (order setting)', 7, t.forApproval, t.forApproval ? RED : undefined],
  ];
  let yy = y + h;
  for (const [text, size, bold, color] of rows) {
    yy -= TB_RH;
    s.line(x, yy, x + w, yy, { w: 0.2 });
    s.text(text, x + 2, yy + TB_RH * 0.3, { size, bold, maxWidth: w - 4, color });
  }
  if (t.forApproval) {
    const a = APPROVAL_BOX;
    s.rect(a.x, a.y, a.w, a.h, { w: 0.5 });
    s.rect(a.x, a.y + a.h - 6, a.w, 6, { fill: LIGHT, w: 0.3 });
    s.text('CLIENT APPROVAL (to be filled by the client)', a.x + 2, a.y + a.h - 4.3, { size: 6.5, bold: true, maxWidth: a.w - 4 });
    const lines = ['Approved [ ]  With comments [ ]  Not approved [ ]', 'Approval ref. no.:', 'Name / designation:', 'Signature & seal:', 'Date:', 'Comments:'];
    const rh = (a.h - 6) / lines.length;
    let ly = a.y + a.h - 6;
    for (const l of lines) {
      ly -= rh;
      s.line(a.x, ly, a.x + a.w, ly, { w: 0.15 });
      s.text(l, a.x + 2, ly + rh * 0.3, { size: 6.2, maxWidth: a.w - 4 });
    }
  }
}

/** Notes in the bottom-left corner (left of the approval box / title block). */
function notes(s: Sheet, list: string[], forApproval: boolean) {
  const right = forApproval ? APPROVAL_BOX.x - 4 : TB.x - 4;
  const width = right - LX;
  let y = TB.y + TB.h - 3;
  s.text('NOTES', LX, y, { size: 7.5, bold: true });
  y -= 4;
  for (const [i, n] of list.entries()) {
    if (y < TB.y + 2) break;
    y = s.para(`${i + 1}. ${n}`, LX, y, width, { size: 5.8, indent: 3 }) - 0.4;
  }
}

// ------------------------------------------------------------------ parts-list sheet

const PL_COLS = [
  { title: 'Part No', w: 22 },
  { title: 'Mark', w: 18 },
  { title: 'Member / description', w: 66 },
  { title: 'Section', w: 30 },
  { title: 'Cut mm', w: 17, align: 'right' as const },
  { title: 'Qty / set', w: 14, align: 'right' as const },
  { title: 'Sets', w: 12, align: 'right' as const },
  { title: 'Total qty', w: 16, align: 'right' as const },
  { title: 'Unit wt kg', w: 18, align: 'right' as const },
  { title: 'Total wt kg', w: 22, align: 'right' as const },
  { title: 'Part drawing no. (per mark)', w: 66 },
  { title: 'Approved drawing ref.', w: 57 },
  { title: 'Remark', w: 34 },
];
const ROW_H = 5;
type TRow = { cells: string[]; bold?: boolean; fill?: ReturnType<typeof rgb> };

function plRows(m: PartsListModel): TRow[] {
  const row = (r: PartsListRow): TRow => ({
    cells: [r.partNo || '–', r.mark, r.description, r.section, r.lengthMm ? String(r.lengthMm) : '', fmtQ(r.qtyPerSet), fmtQ(r.sets), fmtQ(r.totalQty), fmt(r.unitWtKg), fmt(r.totalWtKg), r.partDrawing, r.approved, r.remark],
    fill: r.held ? PALE_RED : undefined,
  });
  const rows: TRow[] = [{ cells: [`STRUCTURAL PARTS (${m.parts.length})`], bold: true, fill: LIGHT }, ...m.parts.map(row)];
  if (!m.parts.length) rows.push({ cells: ['– none –'] });
  if (m.boughtOut.length) rows.push({ cells: [`BOUGHT-OUT – BOLTS, NUTS, JUNCTION BOXES … (${m.boughtOut.length}) – supplied as listed, quantity per set`], bold: true, fill: LIGHT }, ...m.boughtOut.map(row));
  rows.push({ cells: [`Weight of this assembly per set: ${m.perSetKg === null ? '– (sets / qty per set not the same on every line)' : `${fmt(m.perSetKg)} kg`}`], bold: true });
  rows.push({ cells: [`Total for the order${m.sets ? ` (${fmtQ(m.sets)} sets)` : ''}: ${fmt(m.orderKg)} kg`], bold: true, fill: LIGHT });
  if (m.heldKg > 0) rows.push({ cells: [`of which DISCLAIMER – excluded from supply until the client confirms in writing: ${fmt(m.heldKg)} kg`], bold: true, fill: PALE_RED });
  return rows;
}

/** The View box: text only (see approved drawing / red "not available"); returns its bottom y. */
function viewBox(s: Sheet, m: PartsListModel, top: number): number {
  const x = TB.x;
  const w = TB.w;
  let y = top - 4.5;
  s.text('VIEW (no view drawn – nothing assumed)', x + 2, y, { size: 7.5, bold: true });
  y -= 4;
  const shown = m.views.slice(0, 6);
  for (const v of shown) y = s.para(v.text, x + 2, y, w - 4, { size: 6.8, bold: v.red, color: v.red ? RED : undefined }) - 0.6;
  if (m.views.length > shown.length) {
    s.text(`+ ${m.views.length - shown.length} more approved drawing(s) – see the parts table`, x + 2, y, { size: 6.5, color: GREY });
    y -= 3.5;
  }
  const bottom = y - 0.5;
  s.rect(x, bottom, w, top - bottom, { w: m.views.some((v) => v.red) ? 0.9 : 0.5, stroke: m.views.some((v) => v.red) ? RED : undefined });
  return bottom;
}

/** Sheets a parts-list AD will have (first sheet has the heading + view box, the rest only the table). */
function chunkRows(rows: TRow[], first: number, rest: number): TRow[][] {
  const out: TRow[][] = [rows.slice(0, first)];
  for (let i = first; i < rows.length; i += rest) out.push(rows.slice(i, i + rest));
  return out;
}

function approvedLineOf(views: { drawingNo: string | null; red: boolean }[]): { text: string; red: boolean } {
  const nos = views.filter((v) => v.drawingNo && !v.red).map((v) => v.drawingNo!);
  const missing = views.filter((v) => v.red).length;
  if (nos.length) return { text: `Approved drg ${nos.slice(0, 3).join(', ')}${nos.length > 3 ? ` +${nos.length - 3}` : ''}${missing ? ' · some not available' : ''}`, red: !!missing };
  return { text: 'Approved drawing not available', red: true };
}

/** Parts-list assembly sheet: heading, View box (text), parts table, bought-outs per set, weights, notes, title block. */
export async function renderPartsListAdPdf(m: PartsListModel): Promise<{ bytes: Uint8Array; sheets: number }> {
  const doc = await PDFDocument.create();
  const { font, bold } = await fonts(doc);
  doc.setTitle(`${m.drawingNo} ${m.revision} – ${m.title}`);
  doc.setCreator('Ceebuild dashboard – parts-list assembly sheet (rule 217)');
  const rows = plRows(m);
  // First sheet: the table starts under the heading / view box; measured on a scratch page.
  const scratch = new Sheet(doc.addPage([W * MM, H * MM]), font, bold);
  const vb = viewBox(scratch, m, H - M - 4);
  doc.removePage(0);
  const firstTop = Math.min(H - M - 32, vb - 4);
  const restTop = H - M - 16;
  const per = (top: number) => Math.max(5, Math.floor((top - TABLE_FLOOR) / ROW_H) - 1);
  const chunks = chunkRows(rows, per(firstTop), per(restTop));
  const t: TitleInfo = { ...m, approvedLine: approvedLineOf(m.views) };
  for (const [i, chunk] of chunks.entries()) {
    const s = new Sheet(doc.addPage([W * MM, H * MM]), font, bold);
    frame(s, t, i + 1, chunks.length);
    notes(s, m.notes, m.forApproval);
    if (i === 0) {
      s.text(m.title.toUpperCase(), LX, H - M - 8, { size: 12, bold: true, maxWidth: TB.x - LX - 6 });
      s.text(`Item(s): ${m.label || '–'}`, LX, H - M - 14, { size: 7.5, maxWidth: TB.x - LX - 6 });
      s.text(
        `${m.parts.length} part(s) · ${m.boughtOut.length} bought-out · weight per set ${m.perSetKg === null ? '–' : `${fmt(m.perSetKg)} kg`} · order ${fmt(m.orderKg)} kg${m.sets ? ` (${fmtQ(m.sets)} sets)` : ''}`,
        LX,
        H - M - 19,
        { size: 7.5, bold: true, maxWidth: TB.x - LX - 6 },
      );
      viewBox(s, m, H - M - 4);
      s.table(LX, firstTop, PL_COLS, chunk, ROW_H, 6.4);
    } else {
      s.text(`${m.title.toUpperCase()} (continued)`, LX, H - M - 8, { size: 10, bold: true, maxWidth: W - 2 * LX });
      s.table(LX, restTop, PL_COLS, chunk, ROW_H, 6.4);
    }
  }
  return { bytes: await doc.save({ useObjectStreams: true }), sheets: chunks.length };
}

// ------------------------------------------------------------------ AD-00 index

const IDX_COLS = [
  { title: 'Drawing no.', w: 72 },
  { title: 'Rev', w: 12 },
  { title: 'Assembly / title', w: 132 },
  { title: 'Type', w: 46 },
  { title: 'Sheets', w: 14, align: 'right' as const },
  { title: 'Parts', w: 14, align: 'right' as const },
  { title: 'Weight kg', w: 30, align: 'right' as const },
  { title: 'On hold kg', w: 26, align: 'right' as const },
  { title: 'Disclaimers', w: 22, align: 'right' as const },
];
const IDX_RH = 6;

/** Green tick (two strokes) – the check mark of an equal weight; red cross otherwise. */
function checkMark(s: Sheet, x: number, y: number, ok: boolean) {
  if (ok) {
    s.line(x, y + 2.5, x + 2, y + 0.5, { w: 0.9, color: GREEN });
    s.line(x + 2, y + 0.5, x + 5.5, y + 5, { w: 0.9, color: GREEN });
  } else {
    s.line(x, y, x + 4.5, y + 4.5, { w: 0.9, color: RED });
    s.line(x, y + 4.5, x + 4.5, y, { w: 0.9, color: RED });
  }
}

/** AD-00: every AD with type, parts and weight; total vs BOM weight with the check mark; lines in no AD listed. */
export async function renderAnnexIndexPdf(m: AnnexIndexModel): Promise<{ bytes: Uint8Array; sheets: number }> {
  const doc = await PDFDocument.create();
  const { font, bold } = await fonts(doc);
  doc.setTitle(`${m.drawingNo} ${m.revision} – index of the assembly drawing annexure`);
  doc.setCreator('Ceebuild dashboard – assembly drawing annexure AD-00 (rule 217)');
  const body: TRow[] = m.rows.map((r) => ({
    cells: [r.drawingNo, r.revision, r.title, r.type === 'DRAWN' ? 'Drawn (approved-sheet views)' : 'Parts-list sheet (no views)', String(r.sheets), String(r.parts), fmt(r.weightKg), r.heldKg ? fmt(r.heldKg) : '', r.disclaimers ? String(r.disclaimers) : ''],
    fill: r.heldKg || r.disclaimers ? PALE_RED : undefined,
  }));
  const tail: TRow[] = [
    { cells: ['TOTAL (assembly drawings)', '', '', '', String(m.rows.reduce((a, r) => a + r.sheets, 0)), String(m.rows.reduce((a, r) => a + r.parts, 0)), fmt(m.totalKg), fmt(m.rows.reduce((a, r) => a + r.heldKg, 0)), ''], bold: true, fill: LIGHT },
    { cells: ['BOM weight (order BOM)', '', '', '', '', '', fmt(m.bomKg), '', ''], bold: true },
    { cells: [m.ok ? 'Difference – OK (total = BOM weight)' : 'Difference – MISMATCH', '', '', '', '', '', fmt(m.diffKg), '', ''], bold: true, fill: m.ok ? undefined : PALE_RED },
  ];
  const all = [...body, ...tail];
  const top = H - M - 22;
  const per = Math.max(5, Math.floor((top - TABLE_FLOOR - 30) / IDX_RH) - 1);
  const chunks: TRow[][] = [];
  for (let i = 0; i < all.length; i += per) chunks.push(all.slice(i, i + per));
  if (!chunks.length) chunks.push([]);
  const t: TitleInfo = { ...m, title: 'INDEX – ASSEMBLY DRAWING ANNEXURE (AD-00)', approvedLine: { text: 'Approved drawings: as listed on each assembly drawing', red: false } };
  for (const [i, chunk] of chunks.entries()) {
    const s = new Sheet(doc.addPage([W * MM, H * MM]), font, bold);
    frame(s, t, i + 1, chunks.length);
    notes(s, m.notes, m.forApproval);
    s.text(`INDEX – ASSEMBLY DRAWING ANNEXURE${chunks.length > 1 ? ` (${i + 1} of ${chunks.length})` : ''}`, LX, H - M - 8, { size: 12, bold: true });
    s.text('Every assembly drawing of the order (latest revision) with its parts and weight; the total must equal the order BOM weight.', LX, H - M - 14, { size: 7.5, maxWidth: W - 2 * LX });
    let y = s.table(LX, top, IDX_COLS, chunk, IDX_RH, 7.2);
    if (i === chunks.length - 1) {
      y -= 8;
      checkMark(s, LX, y - 1, m.ok);
      s.text(m.ok ? `Total of the assembly drawings ${fmt(m.totalKg)} kg = BOM weight ${fmt(m.bomKg)} kg` : `WEIGHT MISMATCH: assembly drawings ${fmt(m.totalKg)} kg vs BOM ${fmt(m.bomKg)} kg (difference ${fmt(m.diffKg)} kg)`, LX + 8, y, {
        size: 9,
        bold: true,
        color: m.ok ? GREEN : RED,
      });
      if (m.unassigned.length) {
        y -= 7;
        s.text(`BOM LINES IN NO ASSEMBLY DRAWING (${m.unassigned.length}) – assembly set to EXCLUDE`, LX, y, { size: 8, bold: true, color: RED });
        const room = Math.floor((y - 4 - TABLE_FLOOR) / 5);
        const list = m.unassigned.slice(0, Math.max(0, room));
        y = s.table(LX, y - 2.5, [{ title: 'Part No / mark', w: 40 }, { title: 'Description', w: 160 }, { title: 'Weight kg', w: 30, align: 'right' }], list.map((u) => ({ cells: [u.partNo, u.description ?? '', fmt(u.weightKg)] })), 5, 6.6);
        if (m.unassigned.length > list.length) s.text(`… and ${m.unassigned.length - list.length} more`, LX, y - 4, { size: 7, color: RED });
      }
    }
  }
  return { bytes: await doc.save({ useObjectStreams: true }), sheets: chunks.length };
}

// ------------------------------------------------------------------ annexure cover

export interface AnnexCoverModel extends AnnexHeader {
  title: string;
  date: string;
  ads: { drawingNo: string; revision: string; title: string; type: string; status: string }[];
  partDrawings: number;
  withParts: boolean;
  notIncluded: { mark: string; why: string }[];
}

/** First page of the annexure PDF: order, contents (ADs with status, part drawings) and what is not included. */
export async function renderAnnexCoverPdf(c: AnnexCoverModel): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const { font, bold } = await fonts(doc);
  doc.setTitle(c.title);
  const s = new Sheet(doc.addPage([W * MM, H * MM]), font, bold);
  s.rect(M, M, W - 2 * M, H - 2 * M, { w: 0.6 });
  s.text(c.company.toUpperCase(), LX, H - M - 10, { size: 13, bold: true });
  s.text(c.title.toUpperCase(), LX, H - M - 20, { size: 16, bold: true, maxWidth: W - 2 * LX });
  const party = [c.client, c.project ? `(${c.project})` : null].filter(Boolean).join(' ');
  s.text(`PO ${c.poNumber ?? '–'}${party ? ` · ${party}` : ''}${c.state ? ` · ${c.state}` : ''}${c.docketNo ? ` · docket ${c.docketNo}` : ''}`, LX, H - M - 28, { size: 9, maxWidth: W - 2 * LX });
  s.text(`Prepared ${c.date} – latest revision of every drawing; superseded revisions are not included.${c.forApproval ? ' FOR APPROVAL – client approval required.' : ''}`, LX, H - M - 34, { size: 8, color: c.forApproval ? RED : GREY, maxWidth: W - 2 * LX });
  const cols = [
    { title: 'Drawing no.', w: 80 },
    { title: 'Rev', w: 14 },
    { title: 'Title', w: 150 },
    { title: 'Type', w: 50 },
    { title: 'Status', w: 98 },
  ];
  const room = Math.floor((H - M - 44 - 60) / 5.5) - 1;
  const list = c.ads.slice(0, Math.max(0, room));
  let y = s.table(LX, H - M - 42, cols, list.map((a) => ({ cells: [a.drawingNo, a.revision, a.title, a.type, a.status], fill: /DRAFT|SUPERSEDED/.test(a.status) ? PALE_RED : undefined })), 5.5, 7.2);
  if (c.ads.length > list.length) {
    s.text(`… and ${c.ads.length - list.length} more assembly drawing(s)`, LX, y - 4, { size: 7.5 });
    y -= 5;
  }
  y -= 8;
  s.text(c.withParts ? `Part drawings: ${c.partDrawings} per-mark sheet(s), in mark order, after the assembly drawings.` : 'Part drawings: not included (download "with part drawings" to add them).', LX, y, { size: 9, bold: true });
  if (c.notIncluded.length) {
    y -= 6;
    s.text(`Marks without a part drawing in this annexure (${c.notIncluded.length}):`, LX, y, { size: 8, bold: true, color: RED });
    y -= 4;
    const text = c.notIncluded.map((n) => `${n.mark} (${n.why})`).join(', ');
    s.para(text.length > 2400 ? `${text.slice(0, 2400)} …` : text, LX, y, W - 2 * LX, { size: 6.8, color: RED });
  }
  return doc.save({ useObjectStreams: true });
}

// ------------------------------------------------------------------ status stamp (at print)

export interface AnnexStamp {
  text: string;
  tone: 'green' | 'amber' | 'red';
  superseded?: boolean;
}

/**
 * Prints the current status into the title block's status row of every page (the stored PDF says DRAFT; the stored
 * file stays as made, so the stamp always shows the state at the time of printing). Superseded = big red SUPERSEDED.
 */
export async function stampAnnexStatus(pdf: Uint8Array, st: AnnexStamp): Promise<Uint8Array> {
  const doc = await PDFDocument.load(pdf, { ignoreEncryption: true });
  const font: PDFFont = await doc.embedFont(StandardFonts.HelveticaBold);
  const color = st.tone === 'green' ? GREEN : st.tone === 'amber' ? AMBER : RED;
  const y0 = TB.y + TB.h - (STATUS_ROW + 1) * TB_RH;
  for (const page of doc.getPages()) {
    const { width } = page.getSize();
    if (Math.abs(width - W * MM) > 2) continue; // not an annexure sheet
    page.drawRectangle({ x: (TB.x + 0.3) * MM, y: (y0 + 0.3) * MM, width: (TB.w - 0.6) * MM, height: (TB_RH - 0.6) * MM, color: rgb(1, 1, 1) });
    let text = safeText(`Status: ${st.text}`);
    let size = 7;
    while (size > 4.5 && font.widthOfTextAtSize(text, size) > (TB.w - 4) * MM) size -= 0.25;
    while (text.length > 4 && font.widthOfTextAtSize(text, size) > (TB.w - 4) * MM) text = `${text.slice(0, -2)}…`.replace(/……$/, '…');
    page.drawText(safeText(text), { x: (TB.x + 2) * MM, y: (y0 + TB_RH * 0.3) * MM, size, font, color });
    if (st.superseded) {
      const big = 60;
      const t = 'SUPERSEDED';
      const tw = font.widthOfTextAtSize(t, big);
      page.drawText(t, { x: (W * MM - tw) / 2, y: (H * MM) / 2, size: big, font, color: RED, opacity: 0.55 });
    }
  }
  return doc.save();
}
