// Server-side offer PDF (Puja 01-12-2026, offer auto-send). Same content as the quotation page
// (src/app/quotation/[id]/page.tsx): cover letter with the terms, Annexure-A price bid – WITHOUT the
// internal notes (manual price, unit mismatch, finish missing are never printed). pdf-lib, standard
// Helvetica (works in the standalone Docker build). Pure: tests/offerAutoSend.test.ts.

import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { MM, Sheet, safeText } from '../fabdrawing/primitives';

export interface OfferPdfDocket {
  docketNo: string | null;
  id: number;
  partyName: string | null;
  address: string | null;
  utility: string | null;
  deliveryLocation: string | null;
  price: string | null;
  payment: string | null;
  delivery: string | null;
  warranty: string | null;
  approval: string | null;
  inspection: string | null;
}

export interface OfferPdfLine {
  partyItem: string;
  ourItem: string;
  /** "Finish: Hot-dip galvanised" (only when the finish is stated – never the internal flag). */
  finishText: string | null;
  /** Puja 09-12-2026: "Drg: <client's approved drawing no.> (<our drawing no.>)", printed under the item; null = none. */
  drawingText?: string | null;
  hsn: string;
  qty: string;
  uom: string;
  /** The rate only (as the page since 01-12: no working, no warnings). */
  rate: string;
  unitOfQtn: string;
  value: number | null;
  /** 03-12-2026 r4: "Subject to approval of drawing / QAP by <utility>" / "Regret - not quoted", printed under the item. */
  approvalText?: string | null;
}

export interface OfferPdfInput {
  docket: OfferPdfDocket;
  lines: OfferPdfLine[];
  /** Company logo (PNG), optional. */
  logoPng?: Uint8Array | null;
  /** Company header (Head Office, Factory, Email, Phone) and signatory – from the page's fixed text. */
  company?: Partial<typeof COMPANY>;
  /** Terms printed after "7. Delivery Destination" (r4: the subject-to-approval clause). */
  extraTerms?: { label: string; text: string }[];
}

export const COMPANY = {
  name: 'CEEBUILD COMPANY PRIVATE LIMITED',
  short: 'CEEBUILD Company (P) Ltd.',
  headOffice: 'ADVENTZ INFINITY@5, 19th Floor Near Technopolis, Sector V, Salt Lake, Kolkata-700091, WB, India.',
  factory: 'Clipcon Complex, NH-6, Dhulagorh, Sankrail Howrah-711302',
  email: 'Info@ceebuildcompany.com',
  phone: '(+91) 9674766820',
  signatory: 'Ms. Puja Agarwal',
  contact: 'Contact: 88200 44755 / 96747 55238',
};

export const COVER_TEXT = [
  'We are pleased to submit our offer for your kind consideration. This offer has been prepared in accordance with the technical requirements and commercial discussions held, and is subject to the terms and conditions outlined below. The detailed price schedule for the proposed scope of supply is enclosed herewith as Annexure–A for your reference.',
  'We trust that our proposal meets your requirements and assures you of our commitment to quality, reliability, and timely execution. We look forward to the opportunity of working with your esteemed organization and request you to kindly review the enclosed details.',
  'Please feel free to contact us for any clarification or additional information required.',
];

const BLUE = rgb(0x02 / 255, 0x84 / 255, 0xc7 / 255);
const LIGHT_BLUE = rgb(0xe0 / 255, 0xf2 / 255, 0xfe / 255);
const PALE = rgb(0.97, 0.98, 0.99);
const NAVY = rgb(0.12, 0.23, 0.54);
const WHITE = rgb(1, 1, 1);
const GREYTXT = rgb(0.4, 0.45, 0.5);
const REDTXT = rgb(0.75, 0.1, 0.15);

const W = 210;
const H = 297;
const X0 = 12;
const X1 = 198;
const BOTTOM = 22;

export const inrPdf = (n: number) => n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Words wrapped to `width` mm. */
function wrap(s: Sheet, text: string, width: number, size: number, bold = false): string[] {
  const out: string[] = [];
  for (const para of safeText(String(text ?? '')).split(/\n/)) {
    let line = '';
    for (const w of para.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${w}` : w;
      if (line && s.textWidth(next, size, bold) > width) {
        out.push(line);
        line = w;
      } else line = next;
      // A single word wider than the cell: cut it.
      while (s.textWidth(line, size, bold) > width && line.length > 1) {
        let k = line.length - 1;
        while (k > 1 && s.textWidth(line.slice(0, k), size, bold) > width) k--;
        out.push(line.slice(0, k));
        line = line.slice(k);
      }
    }
    out.push(line);
  }
  return out.length ? out : [''];
}

const COLS: { key: keyof OfferPdfLine | 'sl'; label: string; w: number; align: 'left' | 'center' | 'right' }[] = [
  { key: 'sl', label: 'SL NO', w: 9, align: 'center' },
  { key: 'partyItem', label: 'PARTY ITEM NAME', w: 50, align: 'left' },
  { key: 'ourItem', label: 'OUR ITEM NAME', w: 31, align: 'left' },
  { key: 'hsn', label: 'HSN', w: 11, align: 'center' },
  { key: 'qty', label: 'QTY', w: 13, align: 'center' },
  { key: 'uom', label: 'UNIT', w: 11, align: 'center' },
  { key: 'rate', label: 'RATE/UNIT', w: 24, align: 'center' },
  { key: 'unitOfQtn', label: 'UNIT OF QTN', w: 13, align: 'center' },
  { key: 'value', label: 'VALUE', w: 24, align: 'right' },
];

type EmbeddedImage = Awaited<ReturnType<PDFDocument['embedPng']>>;

/** Blue company header (head office, factory, mail, phone) + logo box; returns the y below it. Shared with the regret letter. */
export function drawLetterhead(s: Sheet, c: typeof COMPANY, logo: EmbeddedImage | null, y: number): number {
  const hh = 22;
  s.rect(X0, y - hh, 148, hh, { fill: BLUE, stroke: BLUE });
  s.rect(X0 + 148, y - hh, X1 - X0 - 148, hh, { stroke: BLUE });
  const hl: [string, string][] = [
    ['Head Office : ', c.headOffice],
    ['Factory Address : ', c.factory],
    ['Email id : ', c.email],
    ['Phone : ', c.phone],
  ];
  let hy = y - 4.5;
  for (const [k, v] of hl) {
    s.text(k, X0 + 2, hy, { size: 7, bold: true, color: WHITE });
    s.text(v, X0 + 2 + s.textWidth(k, 7, true), hy, { size: 7, color: WHITE, maxWidth: 144 - s.textWidth(k, 7, true) });
    hy -= 4.6;
  }
  if (logo) {
    const box = { w: X1 - X0 - 152, h: hh - 6 };
    const ratio = Math.min(box.w / (logo.width / MM), box.h / (logo.height / MM));
    const lw = (logo.width / MM) * ratio;
    const lh = (logo.height / MM) * ratio;
    s.page.drawImage(logo, { x: (X0 + 150 + (box.w - lw) / 2 + 2) * MM, y: (y - hh + 3 + (box.h - lh) / 2) * MM, width: lw * MM, height: lh * MM });
  } else s.text('CEEBUILD', X0 + 148 + (X1 - X0 - 148) / 2, y - hh / 2 - 1.5, { size: 11, bold: true, color: BLUE, align: 'center' });
  return y - hh - 3;
}

export async function renderOfferPdf(input: OfferPdfInput): Promise<Uint8Array> {
  const c = { ...COMPANY, ...(input.company ?? {}) };
  const d = input.docket;
  const offerNo = d.docketNo || 'CEE-000000';
  const pdf = await PDFDocument.create();
  pdf.setTitle(`Offer ${offerNo}`);
  pdf.setAuthor(c.name);
  pdf.setSubject(`Offer for supply – ${d.partyName ?? ''}`);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  let logo: Awaited<ReturnType<typeof pdf.embedPng>> | null = null;
  if (input.logoPng?.length) {
    try {
      logo = await pdf.embedPng(input.logoPng);
    } catch {
      logo = null;
    }
  }
  const pages: Sheet[] = [];
  const newPage = () => {
    const page = pdf.addPage([W * MM, H * MM]);
    const s = new Sheet(page, font, bold);
    s.rect(8, 8, W - 16, H - 16, { w: 0.6, stroke: BLUE });
    pages.push(s);
    return s;
  };

  // ---------------------------------------------------------------- page 1: cover letter + terms
  const s = newPage();
  let y = H - 12;
  y = drawLetterhead(s, c, logo, y);

  const strip = (label: string, value: string, h = 7) => {
    s.rect(X0, y - h, 46, h, { fill: BLUE, stroke: BLUE });
    s.rect(X0 + 46, y - h, X1 - X0 - 46, h, { fill: PALE, stroke: BLUE });
    s.text(label, X0 + 2, y - h + 2.3, { size: 7.5, bold: true, color: WHITE, maxWidth: 43 });
    s.text(value, X0 + 48, y - h + 2.3, { size: 8, bold: true, color: NAVY, maxWidth: X1 - X0 - 50 });
    y -= h + 3;
  };
  strip('OFFER NO', offerNo);

  // To block
  const addr = wrap(s, d.address || '<ADDRESS>', X1 - X0 - 10, 7.5);
  const toH = 11 + addr.length * 3.4;
  s.rect(X0, y - toH, X1 - X0, toH, { fill: PALE, stroke: BLUE });
  s.text('TO,', X0 + 2, y - 4, { size: 8, bold: true });
  s.text((d.partyName || '<PARTY NAME>').toUpperCase(), X0 + 5, y - 8, { size: 8.5, bold: true, maxWidth: X1 - X0 - 8 });
  let ay = y - 11.8;
  for (const l of addr) {
    s.text(l, X0 + 5, ay, { size: 7.5, color: GREYTXT });
    ay -= 3.4;
  }
  y -= toH + 3;
  strip('SUB: Offer For Supply under', d.utility || '<UTILITY>');

  // Cover text
  for (const p of COVER_TEXT) {
    for (const l of wrap(s, p, X1 - X0, 8)) {
      s.text(l, X0, y - 3, { size: 8 });
      y -= 3.8;
    }
    y -= 1.5;
  }
  y -= 1;

  // Terms & conditions
  const terms: [string, string | null][] = [
    ['1. Price :', d.price],
    ['2. Payment Terms :', d.payment],
    ['3. Delivery :', d.delivery],
    ['4. Warranty :', d.warranty],
    ['5. Approval :', d.approval],
    ['6. Inspection :', d.inspection],
    ['7. Delivery Destination :', d.deliveryLocation],
    ...(input.extraTerms ?? []).map((t, i): [string, string | null] => [`${8 + i}. ${t.label}`, t.text]),
  ];
  s.rect(X0, y - 6, X1 - X0, 6, { fill: BLUE, stroke: BLUE });
  s.text('Terms & Conditions :', X0 + 2, y - 4.2, { size: 8, bold: true, color: WHITE });
  y -= 6;
  const tTop = y;
  for (const [k, v] of terms) {
    const vl = wrap(s, v || '-', X1 - X0 - 66, 7.8);
    const rh = Math.max(5, vl.length * 3.6 + 1.6);
    s.text(k, X0 + 2, y - 3.6, { size: 7.8, bold: true, color: NAVY });
    vl.forEach((l, i) => s.text(l, X0 + 64, y - 3.6 - i * 3.6, { size: 7.8 }));
    y -= rh;
    s.line(X0, y, X1, y, { w: 0.1, color: rgb(0.9, 0.92, 0.95) });
  }
  s.rect(X0, y, X1 - X0, tTop - y, { stroke: BLUE });
  y -= 5;

  // Signature
  for (const [t, b, col] of [
    ['Thanks & Regards,', true, undefined],
    [`For ${c.name}`, true, NAVY],
    [c.signatory, true, undefined],
    [c.contact, false, GREYTXT],
  ] as [string, boolean, typeof NAVY | undefined][]) {
    s.text(t, X0, y - 3, { size: 8, bold: b, color: col });
    y -= 4.2;
  }
  y -= 1;
  s.text('Enclosed :', X0, y - 3, { size: 8, bold: true, color: NAVY });
  s.text('Annexure-A (Price Bid)', X0 + s.textWidth('Enclosed : ', 8, true), y - 3, { size: 8, bold: true, color: BLUE });

  // ---------------------------------------------------------------- Annexure-A pages
  const tableW = COLS.reduce((a, x) => a + x.w, 0);
  const scale = (X1 - X0) / tableW;
  const cols = COLS.map((x) => ({ ...x, w: x.w * scale }));
  const size = 7;
  const lead = 3.1;
  let a: Sheet | null = null;
  const startSheet = () => {
    a = newPage();
    y = H - 12;
    a.rect(X0, y - 7, X1 - X0, 7, { fill: BLUE, stroke: BLUE });
    a.text('ANNEXURE–A (PRICE BID)', X0 + 3, y - 4.7, { size: 8.5, bold: true, color: WHITE });
    y -= 9;
    // header row
    const hH = 8;
    let x = X0;
    for (const col of cols) {
      a.rect(x, y - hH, col.w, hH, { fill: LIGHT_BLUE, stroke: BLUE, w: 0.2 });
      const hl2 = wrap(a, col.label, col.w - 1.5, 6.3, true);
      hl2.slice(0, 2).forEach((l, i) => a!.text(l, x + col.w / 2, y - (hl2.length > 1 ? 3.4 : 4.9) - i * 2.9, { size: 6.3, bold: true, color: NAVY, align: 'center' }));
      x += col.w;
    }
    y -= hH;
  };
  startSheet();
  if (!input.lines.length) {
    a!.rect(X0, y - 12, X1 - X0, 12, { stroke: BLUE, w: 0.2 });
    a!.text(`No quotation items listed under offer #${offerNo}.`, (X0 + X1) / 2, y - 7, { size: 8, color: GREYTXT, align: 'center' });
  }
  input.lines.forEach((ln, idx) => {
    const cells: { lines: string[]; bold: boolean[]; red?: boolean[] }[] = cols.map((col) => {
      const w = col.w - 2;
      if (col.key === 'sl') return { lines: [String(idx + 1)], bold: [true] };
      if (col.key === 'ourItem') {
        const main = wrap(a!, ln.ourItem || '-', w, size, true);
        const fin = ln.finishText ? wrap(a!, ln.finishText, w, size - 0.6) : [];
        const drg = ln.drawingText ? wrap(a!, ln.drawingText, w, size - 0.6) : [];
        const appr = ln.approvalText ? wrap(a!, ln.approvalText, w, size - 0.6, true) : [];
        const info = [...fin, ...drg];
        return { lines: [...main, ...info, ...appr], bold: [...main.map(() => true), ...info.map(() => false), ...appr.map(() => true)], red: [...main.map(() => false), ...info.map(() => false), ...appr.map(() => true)] };
      }
      if (col.key === 'rate') {
        const main = wrap(a!, ln.rate || '-', w, size, true);
        return { lines: main, bold: main.map(() => true) };
      }
      if (col.key === 'value') return { lines: [ln.value !== null ? inrPdf(ln.value) : '-'], bold: [true] };
      const v = String(ln[col.key as keyof OfferPdfLine] ?? '') || '-';
      const ls = wrap(a!, v, w, size);
      return { lines: ls, bold: ls.map(() => col.key === 'qty') };
    });
    const rowH = Math.max(...cells.map((cl) => cl.lines.length)) * lead + 2.4;
    if (y - rowH < BOTTOM) startSheet();
    let x = X0;
    cols.forEach((col, ci) => {
      a!.rect(x, y - rowH, col.w, rowH, { stroke: BLUE, w: 0.15 });
      const cl = cells[ci];
      cl.lines.forEach((l, li) => {
        const tx = col.align === 'center' ? x + col.w / 2 : col.align === 'right' ? x + col.w - 1 : x + 1;
        const red = !!cl.red?.[li];
        const small = col.key === 'ourItem' && (!cl.bold[li] || red);
        a!.text(l, tx, y - 3.1 - li * lead, { size: small ? size - 0.8 : size, bold: cl.bold[li], color: red ? REDTXT : col.key === 'ourItem' && cl.bold[li] ? NAVY : small ? GREYTXT : undefined, align: col.align });
      });
      x += col.w;
    });
    y -= rowH;
  });

  // Footers (page x of n) on every page.
  pages.forEach((p, i) => {
    p.line(X0, 15, X1, 15, { w: 0.15, color: rgb(0.8, 0.82, 0.85) });
    p.text(`Offer Ref: #${offerNo}`, X0, 11.5, { size: 6.5, color: GREYTXT });
    p.text(`Page ${i + 1} of ${pages.length}`, (X0 + X1) / 2, 11.5, { size: 6.5, color: GREYTXT, align: 'center' });
    p.text(c.short, X1, 11.5, { size: 6.5, color: GREYTXT, align: 'right' });
  });
  for (let i = 1; i < pages.length; i++) {
    // "Sheet k of m" on the Annexure banners.
    pages[i].text(`Sheet ${i} of ${pages.length - 1}`, X1 - 3, H - 16.7, { size: 7, bold: true, color: WHITE, align: 'right' });
  }
  return pdf.save();
}

/** File name as the page saves it: <docket>_<party>.pdf */
export const offerPdfName = (d: { docketNo: string | null; id: number; partyName: string | null }) =>
  `${(d.docketNo || `CEE-${d.id}`).replace(/[/\\?%*:|"<>]/g, '_').trim()}_${(d.partyName || 'PARTY').replace(/[/\\?%*:|"<>]/g, '_').trim()}.pdf`;
