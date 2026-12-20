// Dispatch documents as one A4 PDF (Puja 20-12-2026, "fix krdo" – PDF attachment, not HTML): delivery challan, packing list
// (party DI line items, never "bought-out") and guarantee certificate, Ceebuild logo on each page. Pure (pdf-lib).
import { PDFDocument, StandardFonts, rgb, type PDFImage } from 'pdf-lib';
import { Sheet } from '../fabdrawing/primitives';
import { partyLines, type DeliveryChallanData } from './challanHtml';

const W = 210, H = 297, ML = 14, MR = 196, PT = 72 / 25.4;
const BLUE = rgb(0.12, 0.29, 0.55), RED = rgb(0.75, 0.22, 0.17), SHADE = rgb(0.93, 0.93, 0.93);
const n3 = (v: number | null | undefined) => (v == null ? '' : v.toLocaleString('en-IN', { maximumFractionDigits: 3 }));

function head(s: Sheet, d: DeliveryChallanData, title: string, logo: PDFImage | null): number {
  if (logo) {
    const hMm = 13, wMm = (logo.width / logo.height) * hMm;
    s.page.drawImage(logo, { x: ML * PT, y: (H - 10 - hMm) * PT, width: wMm * PT, height: hMm * PT });
  } else s.text(d.company, ML, H - 18, { size: 13, bold: true, color: BLUE });
  s.text(d.company, MR, H - 14, { size: 11, bold: true, align: 'right', color: BLUE });
  s.text(d.companyAddress, MR, H - 19, { size: 6.5, align: 'right', maxWidth: 120 });
  s.text(d.companyEmail, MR, H - 23, { size: 7, align: 'right' });
  s.line(ML, H - 26, MR, H - 26, { w: 0.5, color: RED });
  s.text(title, W / 2, H - 33, { size: 13, bold: true, align: 'center' });
  return H - 38;
}

/** Two-column box of paragraphs; returns y below. */
function box2(s: Sheet, y: number, left: string[], right: string[]): number {
  const mid = (ML + MR) / 2, wCol = mid - ML - 3;
  let yl = y - 4, yr = y - 4;
  for (const p of left) yl = s.para(p, ML + 1.5, yl, wCol, { size: 7.5, lead: 3.4 }) - 0.8;
  for (const p of right) yr = s.para(p, mid + 1.5, yr, wCol, { size: 7.5, lead: 3.4 }) - 0.8;
  const bottom = Math.min(yl, yr) - 1;
  s.rect(ML, bottom, mid - ML, y - bottom, { w: 0.2 });
  s.rect(mid, bottom, MR - mid, y - bottom, { w: 0.2 });
  return bottom;
}

function table(s: Sheet, y: number, cols: { h: string; w: number; r?: boolean }[], rows: string[][], boldLast = false): number {
  const rh = 6;
  let x = ML;
  s.rect(ML, y - rh, MR - ML, rh, { w: 0.2, fill: SHADE });
  for (const c of cols) {
    s.text(c.h, c.r ? x + c.w - 1 : x + 1, y - 4, { size: 7, bold: true, align: c.r ? 'right' : 'left', maxWidth: c.w - 2 });
    x += c.w;
  }
  y -= rh;
  rows.forEach((r, ri) => {
    x = ML;
    s.rect(ML, y - rh, MR - ML, rh, { w: 0.2 });
    cols.forEach((c, i) => {
      s.text(r[i] ?? '', c.r ? x + c.w - 1 : x + 1, y - 4, { size: 7, bold: boldLast && ri === rows.length - 1, align: c.r ? 'right' : 'left', maxWidth: c.w - 2 });
      x += c.w;
    });
    y -= rh;
  });
  return y;
}

function signs(s: Sheet, y: number, left: string, company: string) {
  s.text(left, ML, y, { size: 7.5 });
  s.text(`For ${company}`, MR, y, { size: 7.5, bold: true, align: 'right' });
  s.text('Authorised signatory', MR, y - 14, { size: 7.5, align: 'right' });
}

export async function renderDispatchDocsPdf(d: DeliveryChallanData, logoPng?: Uint8Array | null, opts: { guaranteePeriod?: string } = {}): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const logo = logoPng ? await pdf.embedPng(logoPng).catch(() => null) : null;
  const page = () => new Sheet(pdf.addPage([W * PT, H * PT]), font, bold);
  const cons = d.diConsignee ?? d.buyer ?? '';
  const parties = (): [string[], string[]] => [
    [`Consignee: ${cons}`, ...(d.contactPersons ? [`Contact persons: ${d.contactPersons}`] : [])],
    [d.billingAddress ? `Billing address: ${d.billingAddress}` : `Buyer: ${d.buyer ?? ''}${d.buyerGstin ? ` (GSTIN ${d.buyerGstin})` : ''}`, `Delivery address: ${d.deliveryAddress ?? ''}`],
  ];
  const vehicle = [`Vehicle no.: ${d.vehicleNo ?? ''}`, d.transporter ? `Transporter: ${d.transporter}${d.lrNo ? ` · LR ${d.lrNo}` : ''}` : d.lrNo ? `LR ${d.lrNo}` : '', d.driverMobile ? `Driver mobile: ${d.driverMobile}` : ''].filter(Boolean);
  const refs = [`PO no.: ${d.poNumber}${d.poDate ? ` dt ${d.poDate}` : ''}`, `DI: ${d.diNo ?? '–'}`, ...(d.projectName || d.project ? [`Project: ${d.projectName ?? d.project}`] : []), `Invoice: ${d.invoiceNo ?? '–'} · E-way bill: ${d.ewayBillNo ?? '–'}`];

  // 1. Delivery challan
  let s = page();
  let y = head(s, d, 'DELIVERY CHALLAN', logo);
  y = box2(s, y, [`Challan no.: ${d.challanNo}`, `Date: ${d.date}`, ...vehicle], refs);
  const [pl, pr] = parties();
  y = box2(s, y, pl, pr) - 3;
  const rows = d.lines.map((l, i) => [String(i + 1), l.partNo ? `${l.partNo} · ${l.markNo}` : l.markNo, l.section ?? '', n3(l.lengthMm), l.clientQty != null ? `${n3(l.clientQty)} ${l.clientUom ?? ''}` : '', n3(l.inspQty), String(l.pieces), n3(l.unitWtKg), n3(l.wtKg)]);
  const pcs = d.lines.reduce((t, l) => t + l.pieces, 0), kg = Math.round(d.lines.reduce((t, l) => t + (l.wtKg ?? 0), 0) * 10) / 10;
  rows.push(['', 'Total', '', '', '', '', String(pcs), '', n3(kg)]);
  y = table(s, y, [{ h: '#', w: 7 }, { h: 'Mark', w: 40 }, { h: 'Section', w: 36 }, { h: 'Length mm', w: 14, r: true }, { h: 'Qty (DI unit)', w: 22, r: true }, { h: 'Qty inspected', w: 18, r: true }, { h: 'Pcs', w: 12, r: true }, { h: 'Unit wt kg', w: 15, r: true }, { h: 'Wt kg', w: 18, r: true }], rows, true);
  if (d.kantaNetKg != null) y = s.para(`Weighbridge (kanta) net: ${n3(d.kantaNetKg)} kg`, ML, y - 5, MR - ML, { size: 7.5 });
  if (d.remarks) y = s.para(`Remarks: ${d.remarks}`, ML, y - 4, MR - ML, { size: 7.5, lead: 3.4 });
  s.text('Material sent against the above PO and DI. Packing list and guarantee certificate enclosed.', ML, y - 5, { size: 7 });
  signs(s, Math.min(y - 20, 60), 'Received the above in good condition – signature & seal of consignee', d.company);

  // 2. Packing list on the party's line items
  s = page();
  y = head(s, d, 'PACKING LIST', logo);
  y = box2(s, y, [`Against challan ${d.challanNo} dt ${d.date}`, ...vehicle], [`PO ${d.poNumber} · DI ${d.diNo ?? '–'}`]) - 3;
  const pls = partyLines(d);
  const prow = pls.map((r) => [r.no != null ? String(r.no) : '', r.description, r.uom ?? '', r.qty ? n3(Math.round(r.qty * 1000) / 1000) : '', String(r.pcs), n3(Math.round(r.kg * 10) / 10)]);
  prow.push(['', 'Total', '', '', String(pls.reduce((t, r) => t + r.pcs, 0)), n3(Math.round(pls.reduce((t, r) => t + r.kg, 0) * 10) / 10)]);
  y = table(s, y, [{ h: 'DI item', w: 14 }, { h: 'Description (as per DI / inspection report)', w: 86 }, { h: 'Unit', w: 14 }, { h: 'Qty', w: 24, r: true }, { h: 'Pcs', w: 20, r: true }, { h: 'Wt kg', w: 24, r: true }], prow, true);
  s.para('Item nos. and descriptions as per the DI / inspection report. Each bundle carries a tag with PO no., item and qty. Weights standard; actual as per kanta.', ML, y - 5, MR - ML, { size: 7 });
  signs(s, Math.min(y - 25, 60), 'Checked by (Stores / QC)', d.company);

  // 3. Guarantee certificate
  s = page();
  y = head(s, d, 'GUARANTEE CERTIFICATE', logo);
  y = s.para(`Ref.: Challan no. ${d.challanNo} dt ${d.date} · Vehicle ${d.vehicleNo ?? ''} · PO no. ${d.poNumber}${d.poDate ? ` dt ${d.poDate}` : ''} · DI ${d.diNo ?? '–'}`, ML, y - 2, MR - ML, { size: 8, lead: 3.8 });
  y = s.para(`To, ${d.buyer ?? ''}${d.diConsignee ? ` – Consignee: ${d.diConsignee}` : ''}`, ML, y - 3, MR - ML, { size: 8, lead: 3.8 });
  y = s.para('We hereby certify that the following material supplied by us against the above PO is new, conforms to the PO specification and approved drawings / GTP, is hot-dip galvanised as per the relevant IS (IS 4759 / IS 2629 for structural parts, IS 4736 for pipes) and has been inspected and cleared by the client before despatch.', ML, y - 3, MR - ML, { size: 8, lead: 3.8 });
  y = table(s, y - 3, [{ h: 'DI item', w: 16 }, { h: 'Material', w: 118 }, { h: 'Unit', w: 18 }, { h: 'Qty', w: 30, r: true }], pls.map((r) => [r.no != null ? String(r.no) : '', r.description, r.uom ?? '', r.qty ? n3(Math.round(r.qty * 1000) / 1000) : String(r.pcs)]));
  const period = opts.guaranteePeriod ?? '18 months from the date of supply or 12 months from the date of commissioning, whichever is earlier, or as per the terms of the PO, whichever is longer';
  y = s.para(`We guarantee the above material against any defect arising from faulty material, workmanship or galvanising for a period of ${period}. Any material found defective within the guarantee period shall be replaced / rectified by us free of cost at site.`, ML, y - 5, MR - ML, { size: 8, lead: 3.8 });
  signs(s, Math.min(y - 20, 60), `Place: Howrah · Date: ${d.date}`, d.company);
  return pdf.save();
}
