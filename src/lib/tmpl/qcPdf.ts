// QC summary PDF for "Email PDF" (template SAT-04 actions). Pure: data in, bytes out (pdf-lib, A4 landscape).
// Order-wise summary of checks (order, item / section type, stage, samples required, checked, pass, NCR, flag)
// and RM lots (heat, TC route, grade, chemical, mechanical, status). Internal QC document of Ceebuild.

import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import { safeText } from '../fabdrawing/primitives';

export interface QcPdfData {
  poNumber: string;
  client: string | null;
  generatedAt: string; // yyyy-mm-dd hh:mm IST
  tiles: { label: string; value: string }[];
  summary: (string | number)[][];
  lots: (string | number)[][];
}

export const QC_SUMMARY_HEAD = ['Order', 'Item/section type', 'Stage', 'Samples required', 'Checked', 'Pass', 'NCR', 'Flag'];
export const QC_LOTS_HEAD = ['RM lot/heat', 'TC route', 'Grade', 'Chemical', 'Mechanical', 'Status'];

const PW = 842;
const PH = 595;
const M = 36;

function fit(text: string, font: PDFFont, size: number, width: number): string {
  let t = safeText(text);
  if (font.widthOfTextAtSize(t, size) <= width) return t;
  while (t.length > 1 && font.widthOfTextAtSize(`${t}…`, size) > width) t = t.slice(0, -1);
  return `${t}…`;
}

export async function renderQcPdf(d: QcPdfData): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`QC summary ${d.poNumber}`);
  pdf.setAuthor('Ceebuild Company Private Limited');
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  let page: PDFPage = pdf.addPage([PW, PH]);
  let y = PH - M;
  const header = () => {
    page.drawText('CEEBUILD COMPANY PRIVATE LIMITED', { x: M, y, size: 12, font: bold });
    page.drawText(safeText(`QC summary – ${d.poNumber}${d.client ? ` (${d.client})` : ''}`), { x: M, y: y - 16, size: 10, font: bold });
    page.drawText(safeText(`Generated ${d.generatedAt} IST from the app (checks, NCRs, RM lots). Internal QC document.`), { x: M, y: y - 30, size: 8, font, color: rgb(0.35, 0.35, 0.35) });
    y -= 46;
  };
  const newPage = () => {
    page = pdf.addPage([PW, PH]);
    y = PH - M;
    header();
  };
  header();

  // tiles line
  const tl = d.tiles.map((t) => `${t.label}: ${t.value}`).join('   |   ');
  page.drawText(fit(tl, font, 8.5, PW - 2 * M), { x: M, y, size: 8.5, font });
  y -= 18;

  const table = (title: string, head: string[], rows: (string | number)[][], widths: number[]) => {
    const total = widths.reduce((a, b) => a + b, 0);
    const ws = widths.map((w) => (w / total) * (PW - 2 * M));
    const rowH = 13;
    if (y < M + 3 * rowH) newPage();
    page.drawText(safeText(title), { x: M, y, size: 10, font: bold });
    y -= 14;
    const drawHead = () => {
      page.drawRectangle({ x: M, y: y - 3, width: PW - 2 * M, height: rowH, color: rgb(0.92, 0.94, 0.97) });
      let x = M + 2;
      head.forEach((h, i) => {
        page.drawText(fit(h, bold, 7.5, ws[i] - 4), { x, y, size: 7.5, font: bold });
        x += ws[i];
      });
      y -= rowH;
    };
    drawHead();
    if (!rows.length) {
      page.drawText('No rows.', { x: M + 2, y, size: 8, font });
      y -= rowH;
    }
    for (const r of rows) {
      if (y < M + rowH) {
        newPage();
        drawHead();
      }
      let x = M + 2;
      r.forEach((c, i) => {
        page.drawText(fit(String(c ?? '–'), font, 7.5, ws[i] - 4), { x, y, size: 7.5, font });
        x += ws[i];
      });
      page.drawLine({ start: { x: M, y: y - 3 }, end: { x: PW - M, y: y - 3 }, thickness: 0.3, color: rgb(0.85, 0.85, 0.85) });
      y -= rowH;
    }
    y -= 10;
  };
  table('Summary of checks', QC_SUMMARY_HEAD, d.summary, [14, 22, 14, 9, 8, 8, 7, 7]);
  table('RM lots', QC_LOTS_HEAD, d.lots, [16, 16, 8, 26, 22, 12]);
  return pdf.save();
}

export const qcPdfFileName = (poNumber: string, date: string) => `QC-summary_${poNumber.replace(/[^A-Za-z0-9-]+/g, '_')}_${date}.pdf`;
