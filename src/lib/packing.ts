// Packing list + weight list (Puja 28-11-2026, inspection call checklist item 7): mark-wise, per inspection
// lot / DI / dispatch – Part No + mark, pieces, kg black / galvanised, bundle no. Pure: weights + PDF bytes.

import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import { COMPANY, COMPANY_ADDRESS, COMPANY_EMAIL } from './inspection/callLetter';
import { SALE_ITEMS_HEADING, splitSaleItems } from './bom/saleItems';

export interface PackingSourceLine {
  markNo: string;
  partNo?: string | null;
  drawingNo?: string | null;
  section?: string | null;
  lengthMm?: number | null;
  unitWtKg?: number | null;
  pieces: number;
  /** Per-piece sale item of the BOM (tag text): listed under "Sale items – supplied separately", never in the structure kg. */
  saleItem?: string | null;
  /** Galvanised parts reused from store (Puja 09-12-2026): "ex 108-B2 x10" – shown as "new mark (ex old mark)". */
  exMark?: string | null;
}

export interface PackingLine extends PackingSourceLine {
  slNo: number;
  blackKg: number | null;
  galvKg: number | null;
  bundleNo: string | null;
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;

/** Black kg = unit wt x pieces; galvanised kg = black x (1 + zinc %). No unit weight / zinc % -> null (shown "–"). */
export function lineWeights(unitWtKg: number | null | undefined, pieces: number, zincPct: number | null | undefined) {
  const black = unitWtKg !== null && unitWtKg !== undefined && unitWtKg > 0 ? r3(unitWtKg * pieces) : null;
  const galv = black !== null && zincPct !== null && zincPct !== undefined && zincPct >= 0 ? r3(black * (1 + zincPct / 100)) : null;
  return { black, galv };
}

/**
 * Lines with zero pieces dropped, numbered, weights computed, one bundle per mark by default (B-1, B-2 ...).
 * Sale items (supplied separately per set / nos) come after the structure marks, as their own lines.
 */
export function buildPackingLines(src: PackingSourceLine[], zincPct: number | null): PackingLine[] {
  const { structure, saleItems } = splitSaleItems(src.filter((l) => l.pieces > 0), (l) => l.saleItem);
  return [...structure, ...saleItems]
    .map((l, i) => {
      // A sale item is supplied as it is: its weight is the BOM weight, no zinc added.
      const w = lineWeights(l.unitWtKg, l.pieces, l.saleItem ? null : zincPct);
      return { ...l, slNo: i + 1, blackKg: w.black, galvKg: w.galv, bundleNo: `B-${i + 1}` };
    });
}

/** Totals: kg = structure kg only; sale-item lines are counted apart (pieces / kg) and never in the structure weight. */
export function packingTotals(lines: (Pick<PackingLine, 'pieces' | 'blackKg' | 'galvKg' | 'bundleNo'> & { saleItem?: string | null })[]) {
  const { structure, saleItems } = splitSaleItems(lines, (l) => l.saleItem);
  return {
    pieces: lines.reduce((a, l) => a + l.pieces, 0),
    blackKg: r3(structure.reduce((a, l) => a + (l.blackKg ?? 0), 0)),
    galvKg: structure.some((l) => l.galvKg !== null) ? r3(structure.reduce((a, l) => a + (l.galvKg ?? 0), 0)) : null,
    bundles: new Set(lines.map((l) => (l.bundleNo ?? '').trim()).filter(Boolean)).size,
    missingWeight: structure.filter((l) => l.blackKg === null).length,
    saleItemLines: saleItems.length,
    saleItemPieces: saleItems.reduce((a, l) => a + l.pieces, 0),
    saleItemKg: r3(saleItems.reduce((a, l) => a + (l.galvKg ?? l.blackKg ?? 0), 0)),
  };
}

/** Actual zinc % from galvanising IN challans (galv vs black kg); null when not measurable. */
export function actualZincPct(rows: { blackKg: number | null; galvKg: number | null }[]): number | null {
  const ok = rows.filter((r) => (r.blackKg ?? 0) > 0 && (r.galvKg ?? 0) > 0);
  const b = ok.reduce((a, r) => a + (r.blackKg ?? 0), 0);
  const g = ok.reduce((a, r) => a + (r.galvKg ?? 0), 0);
  if (b <= 0 || g < b) return null;
  return Math.round(((g - b) / b) * 100 * 1000) / 1000;
}

export interface PackingPdfData {
  listNo: string;
  listDate: string;
  sourceLabel: string;
  poNumber: string;
  poDate: string | null;
  client: string | null;
  project: string | null;
  zincPct: number | null;
  remarks: string | null;
  lines: PackingLine[];
}

const fmt = (n: number | null, d = 3) => (n === null ? '–' : n.toLocaleString('en-IN', { minimumFractionDigits: d, maximumFractionDigits: d }));
const dmy = (s: string | null) => (s ? `${s.slice(8, 10)}-${s.slice(5, 7)}-${s.slice(0, 4)}` : '–');
/** pdf-lib standard fonts are WinAnsi: replace what they cannot draw. */
const safe = (s: string) => s.replace(/[–—]/g, '-').replace(/[^\x20-\x7E]/g, '');

export async function renderPackingListPdf(d: PackingPdfData): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const W = 842;
  const H = 595; // A4 landscape
  const M = 30;
  const cols: { h: string; w: number; right?: boolean; get: (l: PackingLine) => string }[] = [
    { h: 'Sl', w: 28, get: (l) => String(l.slNo) },
    { h: 'Part No', w: 70, get: (l) => l.partNo ?? '' },
    { h: 'Mark', w: 80, get: (l) => (l.exMark ? `${l.markNo} *` : l.markNo) },
    { h: 'Drawing', w: 120, get: (l) => l.drawingNo ?? '' },
    { h: 'Section', w: 110, get: (l) => l.section ?? '' },
    { h: 'Length mm', w: 60, right: true, get: (l) => (l.lengthMm ? String(l.lengthMm) : '') },
    { h: 'Pieces', w: 50, right: true, get: (l) => String(l.pieces) },
    { h: 'Unit wt kg', w: 60, right: true, get: (l) => fmt(l.unitWtKg ?? null) },
    { h: 'Black kg', w: 70, right: true, get: (l) => fmt(l.blackKg) },
    { h: 'Galv kg', w: 70, right: true, get: (l) => fmt(l.galvKg) },
    { h: 'Bundle', w: 64, get: (l) => l.bundleNo ?? '' },
  ];
  const text = (p: PDFPage, s: string, x: number, y: number, size = 8, f: PDFFont = font) => p.drawText(safe(s), { x, y, size, font: f, color: rgb(0, 0, 0) });
  const fit = (s: string, w: number, f: PDFFont, size: number) => {
    let t = safe(s);
    while (t && f.widthOfTextAtSize(t, size) > w - 4) t = t.slice(0, -1);
    return t;
  };
  let page = pdf.addPage([W, H]);
  let y = H - M;
  const header = () => {
    text(page, COMPANY, M, y, 12, bold);
    text(page, 'PACKING LIST & WEIGHT LIST', W - M - 190, y, 12, bold);
    y -= 13;
    text(page, COMPANY_ADDRESS, M, y, 7);
    text(page, COMPANY_EMAIL, W - M - 190, y, 7);
    y -= 16;
    text(page, `List no: ${d.listNo}    Date: ${dmy(d.listDate)}    Against: ${d.sourceLabel}`, M, y, 9, bold);
    y -= 12;
    text(page, `PO: ${d.poNumber}${d.poDate ? ` dt ${dmy(d.poDate)}` : ''}    Client: ${d.client ?? '-'}${d.project ? `    Project: ${d.project}` : ''}`, M, y, 9);
    y -= 16;
    let x = M;
    page.drawRectangle({ x: M, y: y - 3, width: W - 2 * M, height: 14, color: rgb(0.9, 0.9, 0.9) });
    for (const c of cols) {
      const t = fit(c.h, c.w, bold, 8);
      text(page, t, c.right ? x + c.w - 2 - bold.widthOfTextAtSize(t, 8) : x + 2, y, 8, bold);
      x += c.w;
    }
    y -= 14;
  };
  header();
  const { structure, saleItems } = splitSaleItems(d.lines, (l) => l.saleItem);
  for (const l of [...structure, ...saleItems]) {
    if (y < M + 60) {
      page = pdf.addPage([W, H]);
      y = H - M;
      header();
    }
    if (l === saleItems[0]) {
      y -= 4;
      text(page, `${SALE_ITEMS_HEADING} - not part of the fabricated structure, not in the structure kg`, M, y, 8, bold);
      y -= 13;
    }
    let x = M;
    for (const c of cols) {
      const t = fit(c.get(l), c.w, font, 8);
      text(page, t, c.right ? x + c.w - 2 - font.widthOfTextAtSize(t, 8) : x + 2, y, 8);
      x += c.w;
    }
    page.drawLine({ start: { x: M, y: y - 3 }, end: { x: W - M, y: y - 3 }, thickness: 0.3, color: rgb(0.8, 0.8, 0.8) });
    y -= 13;
  }
  const t = packingTotals(d.lines);
  y -= 4;
  text(page, `Total: ${d.lines.length} mark(s), ${t.pieces} pcs, ${t.bundles} bundle(s)    Structure: black ${fmt(t.blackKg)} kg    galvanised ${fmt(t.galvKg)} kg${d.zincPct !== null ? ` (zinc ${d.zincPct}%)` : ''}`, M, y, 9, bold);
  y -= 12;
  if (t.saleItemLines) {
    text(page, `Sale items (supplied separately, not in the structure kg): ${t.saleItemLines} line(s), ${t.saleItemPieces} pcs${t.saleItemKg ? `, ${fmt(t.saleItemKg)} kg` : ''}`, M, y, 8);
    y -= 12;
  }
  if (t.missingWeight) {
    text(page, `${t.missingWeight} mark(s) without unit weight: weight not included.`, M, y, 8);
    y -= 12;
  }
  // Galvanised parts reused from store: "* new mark (ex old mark)" – wrapped over as many lines as needed.
  const ex = d.lines.filter((l) => l.exMark).map((l) => `${l.markNo} (${l.exMark})`);
  if (ex.length) {
    const words = safe(`* Galvanised parts reused from store - new mark (ex old mark): ${ex.join('; ')}`).split(' ');
    let line = '';
    for (const w of words) {
      if (line && font.widthOfTextAtSize(`${line} ${w}`, 8) > W - 2 * M) {
        if (y < M + 24) {
          page = pdf.addPage([W, H]);
          y = H - M;
        }
        text(page, line, M, y, 8);
        y -= 11;
        line = w;
      } else line = line ? `${line} ${w}` : w;
    }
    if (line) {
      if (y < M + 24) {
        page = pdf.addPage([W, H]);
        y = H - M;
      }
      text(page, line, M, y, 8);
      y -= 12;
    }
  }
  if (d.remarks) text(page, `Remarks: ${d.remarks}`, M, y, 8);
  text(page, 'Prepared by', M, M, 8);
  text(page, 'Checked by (QC)', W / 2 - 40, M, 8);
  text(page, `For ${COMPANY}`, W - M - 200, M, 8);
  return pdf.save();
}
