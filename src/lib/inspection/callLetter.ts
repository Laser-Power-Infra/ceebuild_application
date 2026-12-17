// Inspection call letter (A4 portrait PDF, pdf-lib) and its Annexure-A (.xlsx). Pure: takes the
// call as data, returns bytes. Layout follows Ceebuild's call letter (CCPL/0033/2025-26, Sasaram):
// page 1 covering letter, page 2+ Annexure-A mark list with totals.

import { PDFDocument, StandardFonts, rgb, type PDFImage } from 'pdf-lib';
import * as XLSX from 'xlsx';
import { GREY, Sheet } from '../fabdrawing/primitives';
import { drawingRefLabel } from '../drawings/drawingRef';

export const COMPANY = 'CEEBUILD COMPANY PRIVATE LIMITED';
export const COMPANY_ADDRESS = 'CLIPCON COMPLEX, NH-16, DHULAGARH, SANKRAIL, HOWRAH, WEST BENGAL, 711302';
export const COMPANY_EMAIL = 'info@ceebuildcompany.com';
export const ITEM_NAME = 'GALVANIZED FABRICATED STRUCTURAL MATERIALS';
export const WORKING_HOURS = '10:30 am to 6:00 pm';
export const WEEKLY_OFF = 'Sunday';

export interface CallLetterLine {
  drawingNo: string | null;
  drawingRev: string | null;
  /** Our production / part drawing no. ("CB/CEE-000532/PD-2"): printed in brackets after the client's (Puja 09-12-2026). */
  ourDrawingNo?: string | null;
  markNo: string;
  /** Part No. (4P-5 / BO-n / JB-n): printed with the mark when set. */
  partNo?: string | null;
  rmType: string | null;
  section: string | null;
  lengthMm: number | null;
  unitWtKg: number | null;
  bomQty: number | null;
  bomKg: number | null;
  inspQty: number;
  inspKg: number | null;
  /** Per-piece sale item (supplied separately): printed "(sale item)" after the mark, its kg never in the structure total. */
  saleItem?: boolean;
  /** Galvanised parts reused from store (Puja 09-12-2026): "ex 108-B2 x10", printed after the mark. */
  exMark?: string | null;
}

export interface CallLetterData {
  /** CCPL/0034/2026-27 (or a "DRAFT" text before approval). */
  callNo: string;
  /** yyyy-mm-dd */
  callDate: string;
  addresseeName: string;
  addresseeAddress: string;
  poNo: string;
  /** yyyy-mm-dd */
  poDate: string | null;
  project: string;
  /** Utility / TPIA named in the body. */
  agency: string | null;
  /** Proposed inspection date, yyyy-mm-dd. */
  inspectionDate: string | null;
  place: string;
  contactPerson: string | null;
  contactMobile: string | null;
  planningNo: string | null;
  lines: CallLetterLine[];
  /** public/ceebuild-logo.png bytes for the letterhead (null / missing = text header). */
  logoPng?: Uint8Array | null;
  /** Item name in the summary table; default ITEM_NAME (fabricated structure). See callItemName. */
  itemName?: string;
}

/**
 * Item name of the call letter's summary table (Puja 17-12-2026, Bihar UA25Y-00013 pipe earthing call): when no line of
 * the call is a structure fabricated and galvanised by us (every line is supplied already galvanised or bought out),
 * the letter must not say "galvanized fabricated structural materials". A lot with a GI pipe (section in NB) is
 * "GI PIPE EARTHING SETS"; any other such lot is "GALVANIZED MATERIALS (BOUGHT-OUT / PRE-GALVANISED)".
 */
export function callItemName(lines: { section: string | null; preGalvanised: boolean; boughtOut: boolean }[]): string {
  if (!lines.length || lines.some((l) => !l.preGalvanised && !l.boughtOut)) return ITEM_NAME;
  const pipe = lines.some((l) => l.preGalvanised && /\d\s*NB/i.test(l.section ?? ''));
  return pipe ? 'GI PIPE EARTHING SETS' : 'GALVANIZED MATERIALS (BOUGHT-OUT / PRE-GALVANISED)';
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** "2026-04-30" -> "30th April, 2026". */
export function longDate(ymd: string | null | undefined): string {
  if (!ymd || !/^\d{4}-\d{2}-\d{2}/.test(ymd)) return '__________';
  const d = Number(ymd.slice(8, 10));
  const sfx = d % 10 === 1 && d !== 11 ? 'st' : d % 10 === 2 && d !== 12 ? 'nd' : d % 10 === 3 && d !== 13 ? 'rd' : 'th';
  return `${d}${sfx} ${MONTHS[Number(ymd.slice(5, 7)) - 1]}, ${ymd.slice(0, 4)}`;
}

const ddmmyyyy = (ymd: string | null) => (ymd ? `${ymd.slice(8, 10)}-${ymd.slice(5, 7)}-${ymd.slice(0, 4)}` : '');
const kgFmt = (n: number | null | undefined) => (n === null || n === undefined ? '' : String(Math.round(n * 1000) / 1000));
const fixed2 = (n: number) => (Math.round(n * 100) / 100).toFixed(2);

export function callTotals(lines: CallLetterLine[]) {
  return {
    bomQty: lines.reduce((s, l) => s + (l.bomQty ?? 0), 0),
    // Structure kg: sale-item lines (supplied separately) never count in it.
    bomKg: lines.reduce((s, l) => s + (l.saleItem ? 0 : (l.bomKg ?? 0)), 0),
    inspQty: lines.reduce((s, l) => s + l.inspQty, 0),
    inspKg: lines.reduce((s, l) => s + (l.saleItem ? 0 : (l.inspKg ?? 0)), 0),
  };
}

/** Client's drawing no. / rev with ours in brackets: "EPC-PD-2023-HT-011 / R01 (CB/CEE-000532/PD-2)" (Puja 09-12-2026). */
export const drg = (l: CallLetterLine, sep = ' ') => drawingRefLabel([l.drawingNo, l.drawingRev ? `R${l.drawingRev}` : ''].filter(Boolean).join(' / '), l.ourDrawingNo, sep);

/** Annexure-A rows (header + lines + total), shared by the PDF and the Excel file. */
export function annexureRows(d: CallLetterData): { head: string[]; rows: (string | number)[][]; total: (string | number)[] } {
  const head = ['Project', 'Party PO No.', 'Planning No.', 'Drg No./Rev', 'Drg Mark No.', 'RM Type', 'Section', 'Length mm', 'Unit wt per pc (kg)', 'BOM Qty (nos)', 'BOM Qty (kg)', 'Inspection Qty (nos)', 'Inspection Qty (kg)'];
  const rows = d.lines.map((l) => [
    d.project,
    d.poNo,
    d.planningNo ?? '',
    drg(l),
    (l.partNo?.trim() && l.partNo.trim().toUpperCase() !== l.markNo.trim().toUpperCase() ? `${l.partNo.trim()} / ${l.markNo}` : l.markNo) + (l.exMark ? ` (${l.exMark})` : '') + (l.saleItem ? ' (sale item)' : ''),
    l.rmType ?? '',
    l.section ?? '',
    l.lengthMm ?? '',
    l.unitWtKg === null ? '' : Math.round(l.unitWtKg * 1000) / 1000,
    l.bomQty ?? '',
    l.bomKg === null ? '' : Math.round(l.bomKg * 1000) / 1000,
    l.inspQty,
    l.inspKg === null ? '' : Math.round(l.inspKg * 1000) / 1000,
  ]);
  const t = callTotals(d.lines);
  const total = ['Total', '', '', '', '', '', '', '', '', t.bomQty, Math.round(t.bomKg * 1000) / 1000, t.inspQty, Math.round(t.inspKg * 1000) / 1000];
  return { head, rows, total };
}

/** Annexure-A as an .xlsx workbook (one sheet). */
export function annexureXlsx(d: CallLetterData): Buffer {
  const { head, rows, total } = annexureRows(d);
  const aoa: (string | number)[][] = [
    [`${COMPANY}`],
    [`Annexure - A - ${d.project}`],
    [`Ref: ${d.callNo}   Date: ${ddmmyyyy(d.callDate)}   PO: ${d.poNo}`],
    [],
    head,
    ...rows,
    total,
  ];
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!cols'] = [18, 16, 14, 36, 12, 9, 12, 9, 10, 10, 12, 11, 12].map((wch) => ({ wch }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Annexure-A');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx', compression: true }) as Buffer;
}

// ------------------------------------------------------------------ PDF

const W = 210;
const H = 297;
const ML = 18;
const MR = 192;
const BLUE = rgb(0.12, 0.29, 0.55);
const SHADE = rgb(0.8, 0.86, 0.93);

/**
 * Letterhead. With the Ceebuild logo (Puja / Laser 17-12-2026: "Ceebuild logo is missing from the header" – as on our
 * existing call letter) the logo sits on the left and the name / address / mail are right-aligned beside it; without a
 * logo file the old centred text header is used.
 */
function letterhead(s: Sheet, logo?: PDFImage | null) {
  if (logo) {
    const hMm = 13;
    const wMm = (logo.width / logo.height) * hMm;
    const PT = 72 / 25.4;
    s.page.drawImage(logo, { x: ML * PT, y: (H - 10 - hMm) * PT, width: wMm * PT, height: hMm * PT });
    s.text(COMPANY, MR, H - 15, { size: 12.5, bold: true, align: 'right', color: BLUE });
    s.text(COMPANY_ADDRESS, MR, H - 21, { size: 6.8, bold: true, align: 'right', color: BLUE });
    s.text(`Email : ${COMPANY_EMAIL}`, MR, H - 26, { size: 7.5, align: 'right', color: BLUE });
    s.line(ML, H - 28.5, MR, H - 28.5, { w: 0.5, color: BLUE });
    return H - 38;
  }
  s.text(COMPANY, W / 2, H - 20, { size: 17, bold: true, align: 'center', color: BLUE });
  s.text(COMPANY_ADDRESS, W / 2, H - 27, { size: 8.5, bold: true, align: 'center', color: BLUE });
  s.text(`Email : ${COMPANY_EMAIL}`, MR, H - 32, { size: 7.5, align: 'right', color: BLUE });
  s.line(ML, H - 34.5, MR, H - 34.5, { w: 0.5, color: BLUE });
  return H - 44;
}

/** Simple bordered table; returns the y below it. Cell text is shrunk / cut to fit. */
function table(
  s: Sheet,
  x: number,
  y: number,
  widths: number[],
  rows: { cells: string[]; h?: number; bold?: boolean; fill?: boolean; align?: ('left' | 'center' | 'right')[]; size?: number; wrap?: boolean; lineBreaks?: boolean }[],
) {
  for (const r of rows) {
    const h = r.h ?? 6;
    let cx = x;
    widths.forEach((w, i) => {
      s.rect(cx, y - h, w, h, { w: 0.2, fill: r.fill ? SHADE : undefined });
      const t = r.cells[i] ?? '';
      const size = r.size ?? 7.5;
      const align = r.align?.[i] ?? 'left';
      // lineBreaks: only cells with an explicit "\n" go on two lines (the drawing no. with ours below it).
      if ((r.wrap || r.lineBreaks) && t.includes('\n')) {
        const parts = t.split('\n');
        const lead = size * 0.42;
        let ty = y - h / 2 + ((parts.length - 1) * lead) / 2 - size * 0.12;
        for (const p of parts) {
          s.text(p, cx + w / 2, ty, { size, bold: r.bold, align: 'center', maxWidth: w - 1 });
          ty -= lead;
        }
      } else if (r.wrap && s.textWidth(t, size, r.bold) > w - 2) {
        // Wrapped paragraph inside the cell (top aligned).
        s.para(t, cx + 1.2, y - size * 0.45, w - 2.4, { size, bold: r.bold, lead: size * 0.42 });
      } else {
        const tx = align === 'center' ? cx + w / 2 : align === 'right' ? cx + w - 1.2 : cx + 1.2;
        s.text(t, tx, y - h / 2 - size * 0.12, { size, bold: r.bold, align, maxWidth: w - 2 });
      }
      cx += w;
    });
    y -= h;
  }
  return y;
}

/** Lines a paragraph needs at this width (for row heights). */
function lineCount(s: Sheet, t: string, width: number, size: number, bold = false) {
  const words = t.split(/\s+/).filter(Boolean);
  let n = 1;
  let line = '';
  for (const w of words) {
    const next = line ? `${line} ${w}` : w;
    if (line && s.textWidth(next, size, bold) > width) {
      n++;
      line = w;
    } else line = next;
  }
  return n;
}

export async function renderCallLetterPdf(d: CallLetterData): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`Inspection call ${d.callNo}`);
  pdf.setAuthor(COMPANY);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const newSheet = () => new Sheet(pdf.addPage([W * (72 / 25.4), H * (72 / 25.4)]), font, bold);
  let logo: PDFImage | null = null;
  if (d.logoPng) {
    try {
      logo = await pdf.embedPng(d.logoPng);
    } catch {
      logo = null; // bad logo file: text header
    }
  }
  const totals = callTotals(d.lines);
  const width = MR - ML;

  // ---------------- page 1: covering letter
  let s = newSheet();
  let y = letterhead(s, logo);
  const ensure = (need: number) => {
    if (y - need < 18) {
      s = newSheet();
      y = letterhead(s, logo);
    }
  };
  s.text(d.callNo, ML, y, { size: 9.5, bold: true });
  y -= 5;
  s.text(longDate(d.callDate), ML, y, { size: 9.5, bold: true });
  y -= 10;
  s.text(d.addresseeName || '__________', ML, y, { size: 9.5, bold: true, maxWidth: width });
  y -= 4.6;
  for (const part of (d.addresseeAddress || '').split(/\n/).map((p) => p.trim()).filter(Boolean)) {
    y = s.para(part, ML, y, 110, { size: 9.5, bold: true, lead: 4.6 });
  }
  y -= 5;
  s.text('Sub: - Inspection Call letter', ML, y, { size: 9.5, bold: true });
  y -= 5;
  const po = `${d.poNo}${d.poDate ? ` dated ${ddmmyyyy(d.poDate)}` : ''}`;
  y = s.para(`Ref :- Your Supply PO No. ${po} and Project ${d.project}`, ML, y, width, { size: 9.5, bold: true, lead: 4.6 });
  y -= 3;
  y = s.para('With reference to the above, please note the following materials are ready for mass inspection as per the schedule below.', ML, y, width, { size: 9, lead: 4.4 });
  y -= 1;
  s.line(ML, y, MR, y, { w: 0.4, color: GREY });
  y -= 7;
  s.text('Dear Sir,', ML, y, { size: 9 });
  y -= 6;
  y = s.para(
    `This is in reference to the above. We would like to inform you that the following material will be kept ready for mass inspection on ${longDate(d.inspectionDate)}.`,
    ML,
    y,
    width,
    { size: 9, lead: 4.4 },
  );
  y -= 2;

  // Summary table: Project | Item name | Total
  const sw = [44, 96, 34];
  const sx = ML + (width - sw.reduce((a, b) => a + b, 0)) / 2;
  y = table(s, sx, y, sw, [
    { cells: ['Project', 'Item Name', 'Total'], h: 6, fill: true, bold: true, align: ['center', 'center', 'center'] },
    { cells: [d.project, d.itemName ?? ITEM_NAME, `${fixed2(totals.inspKg)} KGS`], h: 12, bold: true, align: ['center', 'center', 'center'], size: 8 },
    { cells: ['', 'Grand Total - ANNEXURE-A', `${fixed2(totals.inspKg)} KGS`], h: 10, fill: true, bold: true, align: ['center', 'center', 'center'], size: 8.5 },
  ]);
  y -= 6;

  const agency = d.agency?.trim() ? ` (${d.agency.trim()})` : '';
  y = s.para(
    `You are requested to forward this inspection call to the department concerned${agency} and arrange for the authorised inspecting officer to conduct the inspection at our works before dispatch, with prior intimation to us.`,
    ML,
    y,
    width,
    { size: 9, lead: 4.4 },
  );
  y -= 4;

  // Place of inspection
  ensure(50);
  s.text('Place of Inspection -', ML, y, { size: 9, bold: true });
  s.line(ML, y - 0.8, ML + s.textWidth('Place of Inspection -', 9, true), y - 0.8, { w: 0.25 });
  y -= 3;
  const pw = [42, width - 50];
  const contact = [d.contactPerson, d.contactMobile].filter((x) => x && x.trim()).join(' - ') || '__________';
  const placeRows: [string, string][] = [
    ['Particular', COMPANY],
    ['Address', d.place],
    ['Contact Person', contact],
    ['Working Hours', WORKING_HOURS],
    ['Weekly Off', WEEKLY_OFF],
  ];
  y = table(
    s,
    ML + 4,
    y,
    pw,
    placeRows.map(([k, v]) => ({ cells: [k, v], h: Math.max(6, 1.6 + lineCount(s, v, pw[1] - 2.4, 8, true) * 3.6), bold: true, size: 8, wrap: true })),
  );
  y -= 8;
  ensure(30);
  s.text('Thanking you,', ML, y, { size: 9 });
  y -= 8;
  s.text('Yours faithfully,', ML, y, { size: 9 });
  y -= 5;
  s.text('For Ceebuild Company Private Limited', ML, y, { size: 9, bold: true });
  y -= 16;
  s.text('Authorised Signatory', ML, y, { size: 9, bold: true });

  // ---------------- page 2+: Annexure-A
  const { head, rows, total } = annexureRows(d);
  // Drg No. column wider (client's no. with ours in brackets below it, Puja 09-12-2026); total width unchanged.
  const aw = [16, 17, 13, 23, 15, 11, 13, 11, 11, 13, 15, 14, 14];
  const ax = ML + (width - aw.reduce((a, b) => a + b, 0)) / 2;
  const heads = ['Project', 'Party PO\nNo.', 'Planning\nNo.', 'Drg No.\n/Rev', 'Drg Mark\nNo.', 'RM\nType', 'Section', 'Length\nmm', 'Unit wt\nper pc', 'BOM Qty\n(nos)', 'BOM Qty\n(kg)', 'Insp. Qty\n(nos)', 'Insp. Qty\n(kg)'];
  void head;
  const numAlign: ('left' | 'center' | 'right')[] = ['center', 'center', 'center', 'center', 'center', 'center', 'center', 'center', 'center', 'center', 'center', 'center', 'center'];
  const cellText = (v: string | number, i: number) => (typeof v === 'number' ? (i === 9 || i === 11 || i === 7 ? String(v) : kgFmt(v)) : v);
  const startAnnexure = (first: boolean) => {
    s = newSheet();
    y = letterhead(s, logo);
    s.text(first ? `Annexure - A - ${d.project}` : `Annexure - A - ${d.project} (continued)`, W / 2, y, { size: 11, bold: true, align: 'center' });
    y -= 4;
    s.text(`Ref: ${d.callNo}   Date: ${ddmmyyyy(d.callDate)}`, W / 2, y, { size: 8, align: 'center', color: GREY });
    y -= 4;
    y = table(s, ax, y, aw, [{ cells: heads, h: 9, bold: true, fill: true, size: 6.5, wrap: true, align: numAlign }]);
  };
  startAnnexure(true);
  rows.forEach((r, i) => {
    // Our drawing no. goes on a second line in the Drg No. cell (the Excel annexure keeps it on one line).
    const two = drg(d.lines[i], '\n');
    const h = two.includes('\n') ? 8 : 5.5;
    if (y - h < 30) startAnnexure(false);
    const cells = r.map(cellText);
    cells[3] = two;
    y = table(s, ax, y, aw, [{ cells, h, size: 6.5, align: numAlign, lineBreaks: true }]);
  });
  if (y - 6 < 30) startAnnexure(false);
  y = table(s, ax, y, aw, [{ cells: total.map(cellText), h: 6, size: 7, bold: true, fill: true, align: numAlign }]);
  y -= 14;
  s.text('For Ceebuild Company Private Limited', MR, y, { size: 8.5, bold: true, align: 'right' });
  y -= 14;
  s.text('Authorised Signatory', MR, y, { size: 8.5, bold: true, align: 'right' });

  return pdf.save();
}
