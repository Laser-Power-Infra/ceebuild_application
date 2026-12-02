// QAP PDF renderer (pure, pdf-lib). Layout follows Puja's prototype (scratch build_qap.py):
// landscape A4, header box on every page (CEEBUILD / title / subtitle / status in red / QAP no, rev,
// date, page), footer with the codes legend and the reference drawing; document control, revision
// history, scope, standards, stage tables (hold rows highlighted), general provisions, points for
// purchaser confirmation and the approval table. Helvetica only: text goes through safeText.

import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage, type PDFPage, type RGB } from 'pdf-lib';
import { safeText } from '@/lib/fabdrawing/primitives';
import { fillQap, holdRows, missingMark, type QapRecord, type QapTemplateBody } from './fill';

const MM = 72 / 25.4;
const PAGE_W = 297 * MM;
const PAGE_H = 210 * MM;
const LM = 15 * MM;
const RM = 15 * MM;
const TOP = PAGE_H - 31 * MM;
const BOTTOM = 18 * MM;
const USABLE = PAGE_W - LM - RM;

const hex = (h: string) => rgb(parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255);
const NAVY = hex('#1F3864');
const BAND = hex('#E8EEF7');
const GRID = hex('#8A94A6');
const HOLD = hex('#FFF2CC');
const RED = hex('#B00020');
const FOOT = hex('#555555');
const WHITE = rgb(1, 1, 1);
const BLACK = rgb(0, 0, 0);

const CELL = 7.2;
const CELL_LEAD = CELL * 1.28;
const PAD_X = 3;
const PAD_Y = 2.2;
const BODY = 8.6;
const BODY_LEAD = 11.5;

export interface QapRenderInput {
  template: QapTemplateBody;
  record: QapRecord;
  /** Ceebuild logo (PNG) for the header of every page; null = the text "CEEBUILD". */
  logoPng?: Uint8Array | null;
}

interface Cell {
  text: string;
  bold?: boolean;
  color?: RGB;
}
interface Seg {
  text: string;
  bold?: boolean;
}

const NUMBER_WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
const numWord = (n: number) => NUMBER_WORDS[n] ?? String(n);

/** Word-wrap to lines that fit `width` (pt); over-long words are cut. */
function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const words = safeText(text).split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = '';
  const fits = (s: string) => font.widthOfTextAtSize(s, size) <= width;
  for (let w of words) {
    while (!fits(w)) {
      // Long token (drawing number, URL): break it.
      let i = w.length - 1;
      while (i > 1 && !fits(w.slice(0, i))) i--;
      if (line) {
        lines.push(line);
        line = '';
      }
      lines.push(w.slice(0, i));
      w = w.slice(i);
    }
    const next = line ? `${line} ${w}` : w;
    if (line && !fits(next)) {
      lines.push(line);
      line = w;
    } else line = next;
  }
  if (line) lines.push(line);
  return lines.length ? lines : [''];
}

class Flow {
  page!: PDFPage;
  y = TOP;
  pageNo = 0;
  constructor(
    readonly doc: PDFDocument,
    readonly font: PDFFont,
    readonly bold: PDFFont,
    readonly record: QapRecord,
    readonly logo: PDFImage | null = null,
  ) {}

  newPage() {
    this.page = this.doc.addPage([PAGE_W, PAGE_H]);
    this.pageNo += 1;
    this.y = TOP;
    this.chrome();
  }

  text(s: string, x: number, y: number, size: number, o: { bold?: boolean; color?: RGB; align?: 'left' | 'center' | 'right'; maxWidth?: number } = {}) {
    const f = o.bold ? this.bold : this.font;
    let t = safeText(s);
    let sz = size;
    if (o.maxWidth) {
      while (sz > 5 && f.widthOfTextAtSize(t, sz) > o.maxWidth) sz -= 0.25;
      while (t.length > 1 && f.widthOfTextAtSize(t, sz) > o.maxWidth) t = t.slice(0, -1);
    }
    const w = f.widthOfTextAtSize(t, sz);
    const dx = o.align === 'center' ? -w / 2 : o.align === 'right' ? -w : 0;
    this.page.drawText(t, { x: x + dx, y, size: sz, font: f, color: o.color ?? BLACK });
  }

  /** Header box and footer legend, on every page. */
  chrome() {
    const r = this.record;
    const x0 = LM;
    const x1 = PAGE_W - RM;
    const ytop = PAGE_H - 10 * MM;
    const hh = 18 * MM;
    const p = this.page;
    p.drawRectangle({ x: x0, y: ytop - hh, width: x1 - x0, height: hh, borderColor: NAVY, borderWidth: 0.8 });
    p.drawLine({ start: { x: x0 + 62 * MM, y: ytop }, end: { x: x0 + 62 * MM, y: ytop - hh }, thickness: 0.8, color: NAVY });
    p.drawLine({ start: { x: x1 - 62 * MM, y: ytop }, end: { x: x1 - 62 * MM, y: ytop - hh }, thickness: 0.8, color: NAVY });
    if (this.logo) {
      // Logo (Puja 01-12-2026: Ceebuild logo in the header of every QAP), fitted in the left cell.
      const lh = 10 * MM;
      const lw = Math.min(54 * MM, (this.logo.width / this.logo.height) * lh);
      p.drawImage(this.logo, { x: x0 + 4 * MM, y: ytop - 12.5 * MM, width: lw, height: lh });
      this.text('Manufacturer / Supplier', x0 + 4 * MM, ytop - 16 * MM, 6.5, { color: NAVY });
    } else {
      this.text('CEEBUILD', x0 + 4 * MM, ytop - 8 * MM, 14, { bold: true, color: NAVY });
      this.text('Manufacturer / Supplier', x0 + 4 * MM, ytop - 13 * MM, 6.5, { color: NAVY });
    }
    const cx = (x0 + 62 * MM + x1 - 62 * MM) / 2;
    const cw = x1 - x0 - 124 * MM - 6;
    this.text('QUALITY ASSURANCE PLAN', cx, ytop - 7.5 * MM, 12, { bold: true, color: NAVY, align: 'center' });
    this.text(r.header_subtitle, cx, ytop - 12.5 * MM, 7.2, { color: NAVY, align: 'center', maxWidth: cw });
    if (r.status) this.text(r.status, cx, ytop - 16.2 * MM, 7, { bold: true, color: RED, align: 'center', maxWidth: cw });
    this.text(`QAP No.: ${r.qap_no}   Rev. ${r.rev}`, x1 - 59 * MM, ytop - 6 * MM, 7.2, { color: NAVY, maxWidth: 57 * MM });
    this.text(`Date: ${r.date}`, x1 - 59 * MM, ytop - 10.5 * MM, 7.2, { color: NAVY });
    this.text(`Page ${this.pageNo}`, x1 - 59 * MM, ytop - 15 * MM, 7.2, { color: NAVY });

    p.drawLine({ start: { x: x0, y: 14 * MM }, end: { x: x1, y: 14 * MM }, thickness: 0.4, color: hex('#9AA5B8') });
    this.text(
      'Codes: P = Perform · W = Witness · V = Verify records · H = Hold point   |   M = Manufacturer (Ceebuild) · C = Purchaser / Client / TPI   |   Class: CR = Critical · MA = Major · MI = Minor',
      x0,
      10.5 * MM,
      6.3,
      { color: FOOT, maxWidth: x1 - x0 },
    );
    const dwg = r.fill?.drawing_no?.trim() ? r.fill.drawing_no.replace(/^Drawing\s+/i, '') : missingMark('drawing_no');
    this.text(`Ref. Dwg: ${dwg}`, x1, 7 * MM, 6.3, { color: FOOT, align: 'right', maxWidth: x1 - x0 });
  }

  ensure(h: number) {
    if (this.y - h < BOTTOM) this.newPage();
  }

  space(mm: number) {
    this.y -= mm * MM;
  }

  pageBreak() {
    this.newPage();
  }

  heading(s: string, level: 1 | 2) {
    const size = level === 1 ? 13 : 10.5;
    const before = level === 1 ? 3 : 0;
    const after = level === 1 ? 5 : 3;
    // keep with next: room for the heading and a few lines of what follows
    this.ensure(size * 1.28 + before + after + (level === 1 ? 50 : 80));
    this.y -= before + size;
    this.text(s, LM, this.y, size, { bold: true, color: NAVY });
    this.y -= size * 0.28 + after;
  }

  /** Wrapped paragraph of (bold / regular) segments. */
  para(segs: Seg[] | string, o: { size?: number; lead?: number; after?: number; indent?: number; keepWithNext?: boolean } = {}) {
    const size = o.size ?? BODY;
    const lead = o.lead ?? BODY_LEAD;
    const parts: Seg[] = typeof segs === 'string' ? [{ text: segs }] : segs;
    const words: { w: string; bold: boolean }[] = [];
    for (const s of parts) for (const w of safeText(s.text).split(/\s+/).filter(Boolean)) words.push({ w, bold: !!s.bold });
    const width = USABLE - (o.indent ?? 0);
    const lines: { w: string; bold: boolean }[][] = [];
    let cur: { w: string; bold: boolean }[] = [];
    let curW = 0;
    for (const word of words) {
      const f = word.bold ? this.bold : this.font;
      const ww = f.widthOfTextAtSize(word.w, size);
      const sp = cur.length ? this.font.widthOfTextAtSize(' ', size) : 0;
      if (cur.length && curW + sp + ww > width) {
        lines.push(cur);
        cur = [];
        curW = 0;
      }
      curW += (cur.length ? this.font.widthOfTextAtSize(' ', size) : 0) + ww;
      cur.push(word);
    }
    if (cur.length) lines.push(cur);
    this.ensure(lead * Math.min(lines.length, 2) + (o.keepWithNext ? 30 : 0));
    for (const line of lines) {
      this.ensure(lead);
      let x = LM + (o.indent ?? 0);
      const y = this.y - size;
      for (const word of line) {
        const f = word.bold ? this.bold : this.font;
        this.page.drawText(word.w, { x, y, size, font: f, color: BLACK });
        x += f.widthOfTextAtSize(word.w, size) + this.font.widthOfTextAtSize(' ', size);
      }
      this.y -= lead;
    }
    this.y -= o.after ?? 3;
  }

  /**
   * Table with wrapped cells. The header row (navy) repeats on each page; rows never split.
   * `fill(i)` gives a row background (i = data row index from 0).
   */
  table(
    widths: number[],
    header: Cell[] | null,
    rows: Cell[][],
    o: { fill?: (i: number) => RGB | undefined; minHeights?: number[]; headerHeight?: number } = {},
  ) {
    const measure = (cells: Cell[]) =>
      cells.map((c, j) => wrap(c.text, c.bold ? this.bold : this.font, CELL, widths[j] - 2 * PAD_X));
    const heightOf = (lines: string[][], min = 0) => Math.max(min, Math.max(...lines.map((l) => l.length)) * CELL_LEAD + 2 * PAD_Y);

    const drawRow = (cells: Cell[], lines: string[][], h: number, bg?: RGB, headerRow = false) => {
      let x = LM;
      const top = this.y;
      for (let j = 0; j < widths.length; j++) {
        this.page.drawRectangle({ x, y: top - h, width: widths[j], height: h, color: bg, borderColor: GRID, borderWidth: 0.4 });
        const c = cells[j] ?? { text: '' };
        const f = c.bold || headerRow ? this.bold : this.font;
        (lines[j] ?? []).forEach((ln, k) => {
          if (!ln) return;
          this.page.drawText(ln, { x: x + PAD_X, y: top - PAD_Y - CELL * 0.9 - k * CELL_LEAD, size: CELL, font: f, color: headerRow ? WHITE : (c.color ?? BLACK) });
        });
        x += widths[j];
      }
      this.y -= h;
    };

    const hdr = header ? { cells: header, lines: measure(header.map((c) => ({ ...c, bold: true }))) } : null;
    const hdrH = hdr ? heightOf(hdr.lines, o.headerHeight) : 0;
    const drawHeader = () => hdr && drawRow(hdr.cells, hdr.lines, hdrH, NAVY, true);

    const first = rows[0] ? heightOf(measure(rows[0]), o.minHeights?.[0]) : 0;
    this.ensure(hdrH + first);
    drawHeader();
    rows.forEach((cells, i) => {
      const lines = measure(cells);
      const h = heightOf(lines, o.minHeights?.[i]);
      if (this.y - h < BOTTOM) {
        this.newPage();
        drawHeader();
      }
      drawRow(cells, lines, h, o.fill?.(i));
    });
  }
}

const c = (text: string, bold = false): Cell => ({ text: String(text ?? ''), bold });
const bands = (i: number) => (i % 2 === 0 ? BAND : undefined);

/** Fill the template with the record and render the QAP PDF. */
export async function renderQapPdf(input: QapRenderInput): Promise<Uint8Array> {
  const { template: t, record: r } = fillQap(input.template, input.record);
  const doc = await PDFDocument.create();
  doc.setTitle(safeText(`QAP ${r.qap_no} Rev ${r.rev}`));
  doc.setAuthor('Ceebuild Company Private Limited');
  doc.setCreator('Ceebuild dashboard');
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const logo = input.logoPng?.length ? await doc.embedPng(input.logoPng).catch(() => null) : null;
  const fl = new Flow(doc, font, bold, r, logo);
  fl.newPage();

  // --- Document control and revision history
  fl.heading('DOCUMENT CONTROL', 1);
  fl.table([62 * MM, USABLE - 62 * MM], [c('Field'), c('Details')], r.document_control.map(([a, b]) => [c(a), c(b)]), { fill: bands });
  fl.space(4);
  fl.heading('Revision history', 2);
  fl.table(
    [14 * MM, 24 * MM, USABLE - 68 * MM, 30 * MM],
    [c('Rev.'), c('Date'), c('Change'), c('By')],
    r.revision_history.map((row) => row.map((x) => c(x))),
  );
  fl.space(5);

  // --- Scope of supply
  fl.heading('SCOPE OF SUPPLY', 1);
  fl.para(r.scope_intro);
  fl.table(
    [62 * MM, 24 * MM, USABLE - 120 * MM, 34 * MM],
    [c('Assembly'), c('Drawing sheet'), c('Main sections'), c('Steel weight (kg)')],
    [...r.assemblies.map((row) => row.map((x) => c(x))), [c('Total', true), c(''), c(''), c(r.assembly_total, true)]],
    { fill: bands },
  );
  fl.space(3);
  if (r.boughtouts_intro) fl.para(r.boughtouts_intro, { keepWithNext: true });
  for (const b of r.boughtouts) fl.para(`•  ${b}`);
  fl.space(3);

  // --- Standards and legend
  fl.heading('REFERENCE STANDARDS AND LEGEND', 1);
  fl.para(
    'Standards marked * are called up in the approved drawing notes; the rest are the related product and test standards applied for inspection. Latest revisions apply unless the drawing states a year.',
  );
  fl.table([62 * MM, USABLE - 62 * MM], [c('Standard'), c('Applies to')], t.standards.map(([a, b]) => [c(a), c(b)]), { fill: bands });
  fl.space(2);
  fl.para([
    { text: 'Inspection codes:', bold: true },
    { text: 'P = Perform, W = Witness, V = Verify records, H = Hold point (no further work until released).' },
    { text: 'Agencies:', bold: true },
    { text: 'M = Manufacturer (Ceebuild) · C = Purchaser / Client or their nominated TPI.' },
    { text: 'Class:', bold: true },
    { text: 'CR = Critical, MA = Major, MI = Minor.' },
  ]);
  fl.pageBreak();

  // --- Stage tables
  const holds = holdRows(t).map((h) => `${h.hold ?? h.comp} (${h.sl})`);
  const holdList = holds.length > 1 ? `${holds.slice(0, -1).join(', ')} and ${holds[holds.length - 1]}` : (holds[0] ?? '');
  fl.heading('QUALITY ASSURANCE PLAN', 1);
  fl.para(
    `The plan has ${numWord(t.sections.length)} stages with ${numWord(holds.length)} hold point${holds.length === 1 ? '' : 's'}${holds.length ? `: ${holdList}` : ''}.`,
  );
  const base = [8, 36, 38, 11, 38, 28, 58, 26, 7, 17];
  const scale = USABLE / base.reduce((a, b) => a + b, 0);
  const cw = base.map((w) => w * scale);
  const stageHdr = ['Sl.', 'Component / operation', 'Characteristic', 'Class', 'Type of check', 'Quantum of check', 'Reference / acceptance norms', 'Record', 'M', 'C'].map((x) => c(x));
  for (const sec of t.sections) {
    fl.heading(`${sec.no}. ${sec.title}`, 2);
    if (sec.intro) fl.para(sec.intro, { keepWithNext: true });
    fl.table(
      cw,
      stageHdr,
      sec.rows.map((row) => [row.sl, row.comp, row.char, row.cls, row.check, row.qty, row.norms, row.rec, row.m, row.c].map((x) => c(x))),
      { fill: (i) => (/^H/i.test(sec.rows[i].c.trim()) ? HOLD : undefined) },
    );
    fl.space(4);
  }

  // --- General provisions
  fl.heading(`${t.sections.length + 1}. General provisions`, 2);
  fl.table([42 * MM, USABLE - 42 * MM], null, t.general_provisions.map(([a, b]) => [c(a, true), c(b)]));
  if (t.annexure_a?.length) {
    fl.space(5);
    fl.heading('ANNEXURE A – INSPECTION FORMATS', 2);
    fl.para('The formats below are issued before production starts and are filled in the Ceebuild dashboard; the printed records form the QA dossier.');
    fl.table(
      [22 * MM, USABLE - 72 * MM, 50 * MM],
      [c('Format'), c('Title'), c('QAP clause')],
      t.annexure_a.map(([a, b, d]) => [c(a, true), c(b), c(d)]),
      { fill: bands },
    );
  }
  fl.pageBreak();

  // --- Points for purchaser confirmation and approval
  fl.heading('POINTS FOR PURCHASER CONFIRMATION', 1);
  if (r.clarifications_intro) fl.para(r.clarifications_intro);
  r.clarifications.forEach(([a, b], i) => fl.para([{ text: `${i + 1}.` }, { text: `${a}:`, bold: true }, { text: b }]));
  fl.space(4);
  fl.heading('APPROVAL', 1);
  const ap = r.approval ?? { prepared: '', reviewed: '', approved: '' };
  const aw = (USABLE - 32 * MM) / 3;
  fl.table(
    [32 * MM, aw, aw, aw],
    [c(''), c('Prepared by'), c('Reviewed by'), c('Approved by')],
    [
      [c('Organisation'), c(ap.prepared), c(ap.reviewed), c(ap.approved)],
      [c('Name'), c(''), c(''), c('')],
      [c('Signature'), c(''), c(''), c('')],
      [c('Date'), c(''), c(''), c('')],
    ],
    { minHeights: [8 * MM, 9 * MM, 14 * MM, 9 * MM], headerHeight: 6 * MM },
  );

  return doc.save();
}
