// Debit note to a vendor (acceptance with debit, D20). A4, pdf-lib. Vendor document: no client /
// project names – it is built from the vendor-safe notice facts only.
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import type { NoticeFacts } from './messages';
import { CHECK_LABEL } from './checks';

export interface DebitNoteInput {
  dnNo: string;
  /** yyyy-mm-dd */
  date: string;
  company: string;
  vendor: { name: string; address: string | null; gstNo: string | null };
  facts: NoticeFacts;
  amount: number;
}

/** Standard fonts are WinAnsi: replace what they cannot draw. */
const safe = (s: string) =>
  s
    .replace(/[−‐‑]/g, '-')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/±/g, '+/-')
    .replace(/[^\x20-\x7E -ÿ–—•]/g, '?');
const dmy = (ymd: string | null) => (ymd && /^\d{4}-\d{2}-\d{2}/.test(ymd) ? `${ymd.slice(8, 10)}-${ymd.slice(5, 7)}-${ymd.slice(0, 4)}` : (ymd ?? '-'));
const inr = (n: number) => n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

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

export async function renderDebitNotePdf(d: DebitNoteInput): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const mm = (v: number) => (v * 72) / 25.4;
  let page: PDFPage = doc.addPage([mm(210), mm(297)]);
  let y = mm(297 - 15);
  const L = mm(15);
  const R = mm(195);
  const text = (s: string, x: number, size = 9, f: PDFFont = font) => page.drawText(safe(s), { x, y, size, font: f, color: rgb(0.1, 0.1, 0.15) });
  const down = (h: number) => {
    y -= h;
    if (y < mm(20)) {
      page = doc.addPage([mm(210), mm(297)]);
      y = mm(297 - 15);
    }
  };

  text(d.company, L, 14, bold);
  down(mm(9));
  text('DEBIT NOTE', L, 16, bold);
  page.drawText(safe(`No. ${d.dnNo}    Date ${dmy(d.date)}`), { x: R - bold.widthOfTextAtSize(safe(`No. ${d.dnNo}    Date ${dmy(d.date)}`), 10), y, size: 10, font: bold });
  down(mm(4));
  page.drawLine({ start: { x: L, y }, end: { x: R, y }, thickness: 0.8, color: rgb(0.12, 0.29, 0.55) });
  down(mm(7));
  text('To:', L, 9, bold);
  text(d.vendor.name, L + mm(10), 10, bold);
  down(mm(4.5));
  for (const ln of wrap(d.vendor.address ?? '', font, 9, R - L - mm(10))) {
    if (!ln) continue;
    text(ln, L + mm(10));
    down(mm(4));
  }
  if (d.vendor.gstNo) {
    text(`GSTIN: ${d.vendor.gstNo}`, L + mm(10));
    down(mm(4));
  }
  down(mm(3));
  const f = d.facts;
  for (const [k, v] of [
    ['Our PO', `${f.poNo}${f.poDate ? ` dated ${dmy(f.poDate)}` : ''}`],
    ['GRN / receipt', `${f.grnNo} dated ${dmy(f.grnDate)}`],
    ['Vehicle no', f.vehicleNo ?? '-'],
    ['Your invoice', f.invoiceNo ?? '-'],
    ['Discrepancy notice', f.noticeNo],
  ]) {
    text(k, L, 9, bold);
    text(v, L + mm(38));
    down(mm(4.5));
  }
  down(mm(3));
  text('We have debited your account as below:', L);
  down(mm(6));
  const cols = [L, L + mm(8), L + mm(60), R - mm(28)];
  text('#', cols[0], 9, bold);
  text('Item', cols[1], 9, bold);
  text('Discrepancy / working', cols[2], 9, bold);
  page.drawText('Rs', { x: R - bold.widthOfTextAtSize('Rs', 9), y, size: 9, font: bold });
  down(mm(2));
  page.drawLine({ start: { x: L, y }, end: { x: R, y }, thickness: 0.4 });
  down(mm(4.5));
  let i = 0;
  for (const it of f.items.filter((x) => x.debit > 0)) {
    i++;
    const left = wrap(`${CHECK_LABEL[it.code]}${it.section ? ` – ${it.section}` : ''}`, font, 8.5, cols[2] - cols[1] - mm(2));
    const mid = wrap(`${it.discrepancy}${it.debitWorking ? `. ${it.debitWorking}` : ''}`, font, 8.5, cols[3] - cols[2]);
    text(String(i), cols[0], 8.5);
    const amt = inr(it.debit);
    page.drawText(amt, { x: R - font.widthOfTextAtSize(amt, 8.5), y, size: 8.5, font });
    const n = Math.max(left.length, mid.length);
    for (let k = 0; k < n; k++) {
      if (left[k]) text(left[k], cols[1], 8.5);
      if (mid[k]) text(mid[k], cols[2], 8.5);
      down(mm(4));
    }
    down(mm(1.5));
  }
  page.drawLine({ start: { x: L, y: y + mm(2) }, end: { x: R, y: y + mm(2) }, thickness: 0.4 });
  down(mm(3));
  const tot = `Total (before GST)  Rs ${inr(d.amount)}`;
  page.drawText(safe(tot), { x: R - bold.widthOfTextAtSize(safe(tot), 10), y, size: 10, font: bold });
  down(mm(5));
  text('GST as applicable. Kindly adjust this debit in your next bill and confirm.', L, 8.5);
  down(mm(16));
  text(`For ${d.company}`, R - mm(70), 9, bold);
  down(mm(14));
  text('Authorised signatory', R - mm(70), 8.5);
  return doc.save();
}
