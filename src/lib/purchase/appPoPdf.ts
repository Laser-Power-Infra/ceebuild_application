// Purchase PO PDF (Puja 25-12-2026, rule 372): our letterhead, PO no., supplier, lines (section, length, bars, kg, rate,
// amount, approved makes), the fixed instructions + the 4 supply conditions. Never our client / site / party names –
// the lines carry only sections and lengths. Pure (pdf-lib only).

import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { MM, Sheet } from '../fabdrawing/primitives';
import { COMPANY, drawLetterhead } from '../offer/offerPdf';
import { SUPPLY_CONDITIONS } from '../vendor/supplyConditions';
import { poInstructions } from './appPo';

export interface AppPoPdfInput {
  poNo: string;
  date: string;
  vendor: string;
  indentNo: string | null;
  deliveryDate: string | null;
  lines: { section: string; lengthMm: number | null; bars: number | null; kg: number | null; rate: number | null; makes: string | null }[];
  toleranceText: string;
  deliveryPlace: string;
  paymentTerms: string;
  otherTerms: string;
}

const NAVY = rgb(0.12, 0.23, 0.54);
const W = 210;
const H = 297;
const X0 = 12;
const X1 = 198;
const dmy = (s: string | null) => (s ? s.split('-').reverse().join('-') : '–');
const inr = (v: number) => v.toLocaleString('en-IN', { maximumFractionDigits: 2 });

export async function buildAppPoPdf(i: AppPoPdfInput): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  let page = pdf.addPage([W * MM, H * MM]);
  let s = new Sheet(page, font, bold);
  let y = drawLetterhead(s, COMPANY, null, H - 12);
  s.text('PURCHASE ORDER', W / 2, y - 6, { size: 12, bold: true, color: NAVY, align: 'center' });
  y -= 13;
  s.text(`PO No.: ${i.poNo}`, X0, y, { size: 9, bold: true });
  s.text(`Date: ${dmy(i.date)}`, X1, y, { size: 9, bold: true, align: 'right' });
  y -= 5;
  s.text(`To: ${i.vendor}`, X0, y, { size: 9, bold: true, maxWidth: 120 });
  if (i.indentNo) s.text(`Our indent: ${i.indentNo}`, X1, y, { size: 8, align: 'right' });
  y -= 5;
  s.text(`Delivery by: ${dmy(i.deliveryDate)}`, X0, y, { size: 9 });
  y -= 7;

  const cols = [
    { h: '#', x: X0, w: 7 },
    { h: 'Section / size', x: X0 + 7, w: 38 },
    { h: 'Length mm', x: X0 + 45, w: 18 },
    { h: 'Bars', x: X0 + 63, w: 12 },
    { h: 'Qty kg', x: X0 + 75, w: 18 },
    { h: 'Rate Rs/kg', x: X0 + 93, w: 18 },
    { h: 'Amount Rs', x: X0 + 111, w: 22 },
    { h: 'Approved makes', x: X0 + 133, w: X1 - X0 - 133 },
  ];
  const row = (vals: string[], b = false) => {
    cols.forEach((c, k) => s.text(vals[k] ?? '', c.x + 1, y, { size: 7.5, bold: b, maxWidth: c.w - 2 }));
    y -= 5;
  };
  s.line(X0, y + 4, X1, y + 4, { w: 0.3 });
  row(cols.map((c) => c.h), true);
  s.line(X0, y + 4, X1, y + 4, { w: 0.3 });
  let kg = 0;
  let amt = 0;
  i.lines.forEach((l, k) => {
    if (y < 40) {
      page = pdf.addPage([W * MM, H * MM]);
      s = new Sheet(page, font, bold);
      y = H - 20;
    }
    const a = (l.kg ?? 0) * (l.rate ?? 0);
    kg += l.kg ?? 0;
    amt += a;
    row([String(k + 1), l.section, l.lengthMm ? String(l.lengthMm) : '', l.bars ? String(l.bars) : '', l.kg ? inr(Math.round(l.kg)) : '', l.rate ? inr(l.rate) : 'awaited', a ? inr(Math.round(a)) : '', l.makes ?? '']);
  });
  s.line(X0, y + 4, X1, y + 4, { w: 0.3 });
  row(['', 'Total (excl. GST)', '', '', inr(Math.round(kg)), '', inr(Math.round(amt)), ''], true);
  y -= 3;
  s.text('Instructions', X0, y, { size: 9, bold: true, color: NAVY });
  y -= 5;
  const lines = [...poInstructions(i), ...SUPPLY_CONDITIONS];
  lines.forEach((t, k) => {
    if (y < 30) {
      page = pdf.addPage([W * MM, H * MM]);
      s = new Sheet(page, font, bold);
      y = H - 20;
    }
    y = s.para(`${k + 1}. ${t}`, X0, y, X1 - X0, { size: 8, lead: 4 }) - 1.5;
  });
  y -= 8;
  s.text(`For ${COMPANY.name}`, X0, y, { size: 9, bold: true, color: NAVY });
  y -= 14;
  s.text('Authorised Signatory', X0, y, { size: 9 });
  return pdf.save();
}
