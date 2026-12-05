// PO annexure (Puja 05-12-2026): the detailed document the supplier gets with our Tally PO no. – sections, lengths,
// bars / nos, kg, rate, value, delivery, supply conditions and approved makes. A4 landscape, pdf-lib. Supplier
// document: built only from vendor-safe facts (no client / project / order names – checked before saving).
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';

export interface AnnexureLine {
  item: string;
  section: string;
  lengthMm: number | null;
  qty: number;
  qtyUnit: string; // Bars | Nos
  kg: number | null;
  rate: number | null;
  rateUnit: string; // KG | NOS | SET
  value: number | null;
  make: string;
}
export interface AnnexureDoc {
  annexureNo: string;
  date: string; // yyyy-mm-dd
  company: string;
  vendor: { name: string; address: string | null; gstNo: string | null };
  tallyPoNo: string;
  tallyPoDate: string | null;
  deliveryDate: string | null;
  lines: AnnexureLine[];
  conditions: string[];
  terms: string | null;
  totalKg: number;
  totalValue: number;
}

const safe = (s: string) =>
  String(s ?? '')
    .replace(/[−‐‑]/g, '-')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/±/g, '+/-')
    .replace(/×/g, 'x')
    .replace(/[^\x20-\x7E\xA0-\xFF–—•]/g, '?');
const dmy = (ymd: string | null) => (ymd && /^\d{4}-\d{2}-\d{2}/.test(ymd) ? `${ymd.slice(8, 10)}-${ymd.slice(5, 7)}-${ymd.slice(0, 4)}` : '-');
const num = (n: number | null, d = 0) => (n == null ? '-' : n.toLocaleString('en-IN', { minimumFractionDigits: d, maximumFractionDigits: d }));

function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const out: string[] = [];
  for (const para of safe(text).split('\n')) {
    let line = '';
    for (const w of para.split(' ')) {
      const next = line ? `${line} ${w}` : w;
      if (font.widthOfTextAtSize(next, size) > width && line) {
        out.push(line);
        line = w;
      } else line = next;
    }
    out.push(line);
  }
  return out;
}

export async function renderAnnexurePdf(d: AnnexureDoc): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const mm = (v: number) => (v * 72) / 25.4;
  const W = mm(297);
  const H = mm(210);
  const L = mm(12);
  const R = W - mm(12);
  let page: PDFPage = doc.addPage([W, H]);
  let y = H - mm(12);
  const text = (t: string, x: number, size = 9, f: PDFFont = font, color = rgb(0.1, 0.12, 0.18)) => page.drawText(safe(t), { x, y, size, font: f, color });
  const newPage = () => {
    page = doc.addPage([W, H]);
    y = H - mm(12);
    text(`${d.annexureNo} (contd.)`, L, 9, bold);
    y -= mm(6);
  };

  text(d.company, L, 14, bold);
  text('PURCHASE ORDER – ANNEXURE', R - bold.widthOfTextAtSize('PURCHASE ORDER – ANNEXURE', 13), 13, bold);
  y -= mm(7);
  text(`Annexure no. ${d.annexureNo}   Date ${dmy(d.date)}`, L, 10, bold);
  text(`Against our PO no. ${d.tallyPoNo}${d.tallyPoDate ? ` dated ${dmy(d.tallyPoDate)}` : ''}`, R - bold.widthOfTextAtSize(safe(`Against our PO no. ${d.tallyPoNo}${d.tallyPoDate ? ` dated ${dmy(d.tallyPoDate)}` : ''}`), 10), 10, bold);
  y -= mm(6);
  text(`To: ${d.vendor.name}`, L, 10, bold);
  y -= mm(4.5);
  for (const ln of wrap(`${d.vendor.address ?? ''}${d.vendor.gstNo ? `   GSTIN ${d.vendor.gstNo}` : ''}`, font, 9, mm(170)).slice(0, 3)) {
    text(ln, L, 9);
    y -= mm(4);
  }
  text(`Delivery required by: ${dmy(d.deliveryDate)}`, L, 10, bold);
  y -= mm(7);

  // table
  const cols: [string, number, 'l' | 'r'][] = [
    ['#', 8, 'r'], ['Item / size', 78, 'l'], ['Length mm', 20, 'r'], ['Qty', 18, 'r'], ['Unit', 12, 'l'], ['kg', 22, 'r'], ['Rate', 18, 'r'], ['Per', 10, 'l'], ['Value Rs', 28, 'r'], ['Approved make', 59, 'l'],
  ];
  const xs: number[] = [];
  let cx = L;
  for (const c of cols) {
    xs.push(cx);
    cx += mm(c[1]);
  }
  const cell = (t: string, i: number, f: PDFFont = font, size = 8.5) => {
    const w = mm(cols[i][1]) - mm(2);
    let s = safe(t);
    while (f.widthOfTextAtSize(s, size) > w && s.length > 3) s = `${s.slice(0, -2)}…`;
    const x = cols[i][2] === 'r' ? xs[i] + mm(cols[i][1]) - mm(1) - f.widthOfTextAtSize(s, size) : xs[i] + mm(1);
    page.drawText(s, { x, y, size, font: f, color: rgb(0.1, 0.12, 0.18) });
  };
  const header = () => {
    page.drawRectangle({ x: L, y: y - mm(1.5), width: R - L, height: mm(6), color: rgb(0.9, 0.92, 0.96) });
    y += mm(0.5);
    cols.forEach((c, i) => cell(c[0], i, bold, 8.5));
    y -= mm(6.5);
  };
  header();
  d.lines.forEach((l, i) => {
    if (y < mm(40)) {
      newPage();
      header();
    }
    cell(String(i + 1), 0);
    cell(l.item, 1);
    cell(l.lengthMm ? num(l.lengthMm) : '-', 2);
    cell(num(l.qty), 3);
    cell(l.qtyUnit, 4);
    cell(num(l.kg, 1), 5);
    cell(num(l.rate, 2), 6);
    cell(l.rateUnit === 'KG' ? 'kg' : l.rateUnit === 'NOS' ? 'no.' : 'set', 7);
    cell(num(l.value, 2), 8);
    cell(l.make, 9);
    page.drawLine({ start: { x: L, y: y - mm(1.8) }, end: { x: R, y: y - mm(1.8) }, thickness: 0.3, color: rgb(0.8, 0.82, 0.86) });
    y -= mm(5.5);
  });
  y -= mm(1);
  cell('Total', 1, bold);
  cell(num(d.totalKg, 1), 5, bold);
  cell(num(d.totalValue, 2), 8, bold);
  y -= mm(5);
  text('Rates excl. GST. GST, freight and payment terms as per our PO.', L, 8.5);
  y -= mm(7);

  const block = (title: string, items: string[]) => {
    if (y < mm(30)) newPage();
    text(title, L, 10, bold);
    y -= mm(5);
    items.forEach((t, i) => {
      for (const [j, ln] of wrap(`${items.length > 1 ? `${i + 1}. ` : ''}${t}`, font, 8.5, R - L - mm(4)).entries()) {
        if (y < mm(15)) newPage();
        text(ln, L + (j ? mm(4) : 0), 8.5);
        y -= mm(4);
      }
    });
    y -= mm(3);
  };
  block('Supply conditions', d.conditions);
  if (d.terms) block('Other terms', [d.terms]);
  block('General', [
    'No negative tolerance is accepted on any size. Lengths as ordered (+20 to +30 mm); full lengths as listed, no joints.',
    'Every lot with a valid mill test certificate. Rejection, if any, is per size lot in totality.',
    'Quote our PO no. and this annexure no. on the invoice, challan and TC.',
  ]);
  if (y < mm(25)) newPage();
  y = Math.min(y, mm(25));
  text(`For ${d.company}`, R - mm(70), 9, bold);
  y -= mm(10);
  text('Authorised signatory', R - mm(70), 9);
  return doc.save();
}
