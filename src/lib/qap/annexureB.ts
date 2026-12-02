// Internal QAP copy (Puja 01-12-2026, qap_engine.py --params): the client PDF + "ANNEXURE B –
// PARAMETERS RECORDED AGAINST EACH QAP LINE" listing every parameter of every line. Pure (pdf-lib):
// the stored revision PDF is loaded and the annexure pages are appended (landscape A4, Helvetica).

import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import { safeText } from '@/lib/fabdrawing/primitives';
import { limitLabel, type QapLineDef } from '@/lib/qa/qapParams';

const MM = 72 / 25.4;
const W = 297 * MM;
const H = 210 * MM;
const M = 12 * MM;
const SIZE = 7;
const LEAD = 8.6;
const NAVY = rgb(0.12, 0.22, 0.39);
const GRID = rgb(0.54, 0.58, 0.65);
const BAND = rgb(0.91, 0.93, 0.97);

export const ANNEX_B_HEADER = ['QAP Sl.', 'Parameter code', 'Parameter', 'Type', 'Unit', 'Limit / rule', 'Recorded per', 'File'];
const WIDTHS = [6, 14, 30, 7, 7, 20, 10, 6];

export function annexureBTable(lines: Pick<QapLineDef, 'sl' | 'params'>[]): string[][] {
  return lines.flatMap((l) => l.params.map((p) => [l.sl, p.code, p.name, p.ptype, p.unit ?? '', limitLabel(p), p.perScope, p.evidence ? 'Yes' : '']));
}

function wrap(text: string, f: PDFFont, width: number): string[] {
  const out: string[] = [];
  let cur = '';
  for (const w of safeText(text).split(/\s+/)) {
    const next = cur ? `${cur} ${w}` : w;
    if (f.widthOfTextAtSize(next, SIZE) > width && cur) {
      out.push(cur);
      cur = w;
    } else cur = next;
  }
  if (cur) out.push(cur);
  return out.length ? out : [''];
}

export async function appendAnnexureB(pdf: Uint8Array, input: { qapNo: string; rev: string; lines: Pick<QapLineDef, 'sl' | 'params'>[] }): Promise<Uint8Array> {
  const doc = await PDFDocument.load(pdf);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const usable = W - 2 * M;
  const cw = WIDTHS.map((x) => (x * usable) / WIDTHS.reduce((a, b) => a + b, 0));
  let page: PDFPage | null = null;
  let y = 0;
  let pageNo = 0;

  const row = (cells: string[], f: PDFFont, fill?: ReturnType<typeof rgb>) => {
    const wrapped = cells.map((c, i) => wrap(c, f, cw[i] - 4));
    const h = Math.max(...wrapped.map((w) => w.length)) * LEAD + 4;
    if (!page || y - h < M + 10) newPage();
    let x = M;
    wrapped.forEach((ls, i) => {
      page!.drawRectangle({ x, y: y - h, width: cw[i], height: h, borderColor: GRID, borderWidth: 0.5, color: fill });
      ls.forEach((t, k) => page!.drawText(t, { x: x + 2, y: y - 2 - SIZE - k * LEAD, size: SIZE, font: f }));
      x += cw[i];
    });
    y -= h;
  };
  const newPage = () => {
    page = doc.addPage([W, H]);
    pageNo++;
    y = H - M;
    page.drawText(safeText(`${input.qapNo} Rev. ${input.rev} – internal copy`), { x: M, y: 8 * MM, size: 7, font, color: GRID });
    page.drawText(`Annexure B – page ${pageNo}`, { x: W - M - 70, y: 8 * MM, size: 7, font, color: GRID });
    if (pageNo === 1) {
      page.drawText('ANNEXURE B – PARAMETERS RECORDED AGAINST EACH QAP LINE', { x: M, y: y - 12, size: 11, font: bold, color: NAVY });
      y -= 18;
      for (const t of wrap(
        'Every inspection is recorded in the Ceebuild app against the supply it covers (order, PO item, BOM mark / part, RM lot, fabrication lot, galvanizing lot, consignment). Limits are checked on entry.',
        font,
        usable,
      )) {
        page.drawText(t, { x: M, y: y - 9, size: 8, font });
        y -= 11;
      }
      y -= 4;
    }
    const hdr = ANNEX_B_HEADER;
    let x = M;
    const h = LEAD + 4;
    hdr.forEach((t, i) => {
      page!.drawRectangle({ x, y: y - h, width: cw[i], height: h, borderColor: GRID, borderWidth: 0.5, color: BAND });
      page!.drawText(safeText(t), { x: x + 2, y: y - 2 - SIZE, size: SIZE, font: bold });
      x += cw[i];
    });
    y -= h;
  };

  newPage();
  for (const r of annexureBTable(input.lines)) row(r, font);
  return doc.save();
}
