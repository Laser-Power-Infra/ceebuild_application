// All live marks with their part drawings, section-wise (Puja 24-12-2026: "sabhi live mark nos ki list with drawing,
// sorted section wise, first page with summary of all sections"). Pure – sorting, summary and the A4 list pages; the
// marks and drawing pages come from src/modules/factory/server/liveDrawings.ts.
import { createHash } from 'node:crypto';
import { StandardFonts, rgb, type PDFDocument, type PDFFont, type PDFPage } from 'pdf-lib';
import { sectionType, type SectionType } from './cutRegister';
import { wrapCell } from './stagePlanPdf';

export interface LiveMark {
  orderId: number;
  order: string; // WO-<id> only (rule 241: no party / PO on factory papers)
  mark: string;
  sectionKey: string;
  section: string;
  lengthMm: number | null;
  qty: number;
  kg: number;
  /** Part drawing no. + revision, null = none made yet. */
  drawing: string | null;
  validated: boolean;
  /** Supply on hold until the client confirms. */
  hold: boolean;
}

export interface SectionSum { sectionKey: string; section: string; marks: number; qty: number; kg: number; drawings: number; missing: number }

const TYPE_ORDER: SectionType[] = ['Angle', 'Channel', 'Flat / plate', 'Round bar', 'Square bar', 'Pipe', 'Other'];
const typeRank = (m: Pick<LiveMark, 'sectionKey' | 'section'>) => TYPE_ORDER.indexOf(sectionType(m.sectionKey, m.section));
const num = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });

/** Section (type, then size), then order, then mark. */
export function sortLiveMarks(marks: LiveMark[]): LiveMark[] {
  return [...marks].sort((a, b) => typeRank(a) - typeRank(b) || num(a.sectionKey, b.sectionKey) || a.orderId - b.orderId || num(a.mark, b.mark) || (a.lengthMm ?? 0) - (b.lengthMm ?? 0));
}

export function sectionSummary(marks: LiveMark[]): SectionSum[] {
  const by = new Map<string, SectionSum>();
  for (const m of sortLiveMarks(marks)) {
    const s = by.get(m.sectionKey) ?? { sectionKey: m.sectionKey, section: m.section, marks: 0, qty: 0, kg: 0, drawings: 0, missing: 0 };
    s.marks++;
    s.qty += m.qty;
    s.kg += m.kg;
    if (m.drawing) s.drawings++;
    else s.missing++;
    by.set(m.sectionKey, s);
  }
  return [...by.values()];
}

/** Changes when a mark, its section / length / qty / hold, or its drawing revision changes – the file is sent again only then. */
export function liveMarksHash(marks: LiveMark[]): string {
  return createHash('sha256').update(sortLiveMarks(marks).map((m) => [m.orderId, m.mark, m.sectionKey, m.lengthMm, m.qty, m.drawing, m.hold].join('|')).join('\n')).digest('hex').slice(0, 24);
}

const W = 595.28, H = 841.89, M = 28;
const ascii = (s: string) => s.replace(/[–—]/g, '-').replace(/[×]/g, 'x').replace(/[Ø]/g, 'dia ').replace(/[·]/g, '-').replace(/[^\x20-\x7E]/g, '');
const n0 = (v: number) => Math.round(v).toLocaleString('en-IN');

/** Page 1 = summary of all sections (always one page), then the mark list section by section. */
export async function drawLiveMarkPages(doc: PDFDocument, marksIn: LiveMark[], day: string, unreadable: Set<LiveMark> = new Set()): Promise<void> {
  const f = await doc.embedFont(StandardFonts.Helvetica);
  const b = await doc.embedFont(StandardFonts.HelveticaBold);
  const marks = sortLiveMarks(marksIn);
  const has = (m: LiveMark) => !!m.drawing && !unreadable.has(m);
  const sums = sectionSummary(marks.map((m) => (has(m) ? m : { ...m, drawing: null })));
  const right = (p: PDFPage, t: string, xEnd: number, y: number, size: number, font: PDFFont, color = rgb(0, 0, 0)) => p.drawText(t, { x: xEnd - font.widthOfTextAtSize(t, size), y, size, font, color });
  const red = rgb(0.75, 0.1, 0.1);

  const page = doc.addPage([W, H]);
  page.drawText('Ceebuild - Live marks with part drawings', { x: M, y: H - M - 12, size: 14, font: b });
  right(page, `As on ${day}`, W - M, H - M - 11, 9, b);
  page.drawText('Summary of all sections', { x: M, y: H - M - 32, size: 11, font: b });
  const top = H - M - 42;
  const rowH = Math.min(17, (top - M - 34) / (sums.length + 2)); // every section on this one page
  const size = Math.min(9.5, rowH * 0.68);
  const ends = [M + 22, 0, M + 290, M + 350, M + 420, M + 480, W - M - 4];
  const row = (vals: string[], y: number, font: PDFFont, warn = false) => {
    right(page, vals[0], ends[0], y, size, font);
    page.drawText(ascii(vals[1]), { x: M + 32, y, size, font });
    for (let i = 2; i < 7; i++) right(page, vals[i], ends[i], y, size, font, warn && i === 6 ? red : rgb(0, 0, 0));
  };
  let y = top - rowH;
  page.drawRectangle({ x: M, y: y - rowH * 0.28, width: W - 2 * M, height: rowH, color: rgb(0.88, 0.9, 0.94) });
  row(['No.', 'Section', 'Marks', 'Pcs', 'Weight kg', 'Drawings', 'No drawing'], y, b);
  sums.forEach((s, i) => {
    y -= rowH;
    if (i % 2) page.drawRectangle({ x: M, y: y - rowH * 0.28, width: W - 2 * M, height: rowH, color: rgb(0.96, 0.96, 0.96) });
    row([String(i + 1), s.section, n0(s.marks), n0(s.qty), n0(s.kg), n0(s.drawings), s.missing ? n0(s.missing) : '-'], y, f, s.missing > 0);
  });
  y -= rowH;
  const t = (k: 'marks' | 'qty' | 'kg' | 'drawings' | 'missing') => sums.reduce((a, s) => a + s[k], 0);
  page.drawRectangle({ x: M, y: y - rowH * 0.28, width: W - 2 * M, height: rowH, color: rgb(0.88, 0.9, 0.94) });
  row(['', 'Total', n0(t('marks')), n0(t('qty')), n0(t('kg')), n0(t('drawings')), n0(t('missing'))], y, b, t('missing') > 0);
  page.drawText('Pcs and weight are the order qty in the BOM. Mark list and drawings follow in the same section order.', { x: M, y: M - 4, size: 8, font: f });

  // Mark list
  const cols = [{ h: 'No.', w: 26 }, { h: 'Order', w: 38 }, { h: 'Mark no.', w: 176 }, { h: 'Length mm', w: 48 }, { h: 'Pcs', w: 40 }, { h: 'Part drawing', w: 145 }, { h: 'Status', w: 66 }];
  const xs = cols.reduce<number[]>((a, c, i) => [...a, i ? a[i - 1] + cols[i - 1].w : M], []);
  let p!: PDFPage;
  const newPage = () => {
    p = doc.addPage([W, H]);
    p.drawText('Live marks, section wise', { x: M, y: H - M - 12, size: 12, font: b });
    right(p, `As on ${day}`, W - M, H - M - 11, 9, b);
    y = H - M - 26;
  };
  const colHead = () => {
    p.drawRectangle({ x: M, y: y - 14, width: W - 2 * M, height: 14, color: rgb(0.88, 0.9, 0.94) });
    cols.forEach((c, i) => p.drawText(c.h, { x: xs[i] + 2, y: y - 10, size: 8, font: b }));
    y -= 14;
  };
  newPage();
  let no = 0;
  let cur = '';
  for (const m of marks) {
    const status = m.hold ? 'HOLD' : !m.drawing ? 'NO DRAWING' : !has(m) ? 'FILE NOT READ' : m.validated ? 'Validated' : 'Not validated';
    const cells = [String(++no), m.order, m.mark, m.lengthMm ? String(m.lengthMm) : '-', n0(m.qty), m.drawing ?? '-', status].map((v, i) => wrapCell(ascii(v), f, 8, cols[i].w - 4));
    const h = 4 + 9 * Math.max(...cells.map((c) => c.length));
    const isNew = m.sectionKey !== cur;
    if (y - h - (isNew ? 36 : 0) < M) { newPage(); if (!isNew) colHead(); }
    if (isNew) {
      cur = m.sectionKey;
      y -= 6;
      p.drawText(ascii(m.section), { x: M, y: y - 11, size: 10.5, font: b });
      y -= 16;
      colHead();
    }
    cells.forEach((c, i) => c.forEach((s, k) => p.drawText(s, { x: xs[i] + 2, y: y - 9.5 - 9 * k, size: 8, font: f, color: i === 6 && status !== 'Validated' ? red : rgb(0, 0, 0) })));
    y -= h;
    p.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.3, color: rgb(0.8, 0.8, 0.8) });
  }
}
