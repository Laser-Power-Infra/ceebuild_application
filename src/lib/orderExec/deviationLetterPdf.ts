// Deviation letter (contract review, spec 7C): A4, pdf-lib, Ceebuild logo in the header – never Laser.
// Text letters (extension of time) use the same renderer with their own body.
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';

export interface LetterInput {
  refNo: string;
  /** yyyy-mm-dd */
  date: string;
  to: { name: string; address: string | null };
  subject: string;
  intro: string;
  points: string[];
  closing: string;
  signatory: string;
  /** public/ceebuild-logo.png bytes (null = text header only). */
  logoPng: Uint8Array | null;
}

const safe = (s: string) =>
  s
    .replace(/[−‐‑]/g, '-')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/²/g, '2')
    .replace(/×/g, 'x')
    .replace(/≤/g, '<=')
    .replace(/[^\x20-\x7E -ÿ–—•]/g, '?');
const dmy = (ymd: string) => (/^\d{4}-\d{2}-\d{2}/.test(ymd) ? `${ymd.slice(8, 10)}-${ymd.slice(5, 7)}-${ymd.slice(0, 4)}` : ymd);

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

export async function renderLetterPdf(d: LetterInput): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const mm = (v: number) => (v * 72) / 25.4;
  const W = mm(210);
  const H = mm(297);
  let page: PDFPage = doc.addPage([W, H]);
  const L = mm(20);
  const width = mm(170);
  let y = H - mm(15);
  const ink = rgb(0.1, 0.1, 0.15);

  // Header: Ceebuild logo (left) + company name.
  if (d.logoPng) {
    try {
      const img = await doc.embedPng(d.logoPng);
      const h = mm(16);
      const w = (img.width / img.height) * h;
      page.drawImage(img, { x: L, y: y - h, width: w, height: h });
    } catch {
      /* bad logo file: text header only */
    }
  }
  page.drawText('CEEBUILD COMPANY', { x: W - L - bold.widthOfTextAtSize('CEEBUILD COMPANY', 13), y: y - mm(7), size: 13, font: bold, color: ink });
  y -= mm(20);
  page.drawLine({ start: { x: L, y }, end: { x: W - L, y }, thickness: 0.8, color: rgb(0.2, 0.3, 0.6) });
  y -= mm(8);

  const line = (s: string, f: PDFFont = font, size = 10) => {
    for (const l of wrap(s, f, size, width)) {
      if (y < mm(25)) {
        page = doc.addPage([W, H]);
        y = H - mm(20);
      }
      page.drawText(l, { x: L, y, size, font: f, color: ink });
      y -= size * 1.45;
    }
  };
  line(`Ref.: ${d.refNo}`);
  line(`Date: ${dmy(d.date)}`);
  y -= 6;
  line('To,');
  line(d.to.name, bold);
  if (d.to.address) line(d.to.address);
  y -= 6;
  line(`Sub: ${d.subject}`, bold);
  y -= 4;
  line(d.intro);
  y -= 4;
  d.points.forEach((p, i) => {
    line(`${i + 1}. ${p}`);
    y -= 2;
  });
  y -= 6;
  line(d.closing);
  y -= 16;
  line('For Ceebuild Company', bold);
  y -= 24;
  line(d.signatory);
  return doc.save();
}
