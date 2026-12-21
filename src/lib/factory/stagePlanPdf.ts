// Daily stage plans as ONE portrait A4 PDF (Puja 21-12-2026: "excel attachments ki tarah jaenge, print bhi ni ho paega –
// ek pdf bhejo portrait view mein, aise ni"). Pure – pdf-lib only. Cutting plan (section → bar → card lines) and every
// stage's ready lines as tables; header with date and "only valid for today" on every page.
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import type { SheetSection } from '@/lib/planning/cuttingSheet';
import type { StagePlan } from './stagePlanText';

const W = 595.28, H = 841.89, M = 28;
const safe = (s: unknown) => String(s ?? '').replace(/[^\x20-\x7E]/g, (c) => ({ '–': '-', '—': '-', '×': 'x', '·': '-', '’': "'", '“': '"', '”': '"' } as Record<string, string>)[c] ?? '');

function fit(text: string, font: PDFFont, size: number, width: number): string {
  let t = safe(text);
  if (font.widthOfTextAtSize(t, size) <= width) return t;
  while (t.length > 1 && font.widthOfTextAtSize(`${t}..`, size) > width) t = t.slice(0, -1);
  return `${t}..`;
}

export async function stagePlanPdf(sections: SheetSection[], plans: StagePlan[], dayDdMmYyyy: string): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const f = await doc.embedFont(StandardFonts.Helvetica);
  const b = await doc.embedFont(StandardFonts.HelveticaBold);
  let page: PDFPage = doc.addPage([W, H]);
  let y = 0;
  let pageNo = 0;
  const head = () => {
    pageNo++;
    page.drawText(safe(`Ceebuild - Daily plan ${dayDdMmYyyy}`), { x: M, y: H - M - 12, size: 13, font: b });
    page.drawText('Only valid for today', { x: W - M - b.widthOfTextAtSize('Only valid for today', 9), y: H - M - 11, size: 9, font: b, color: rgb(0.75, 0.1, 0.1) });
    page.drawText(`Page ${pageNo}`, { x: W - M - 40, y: M - 12, size: 8, font: f, color: rgb(0.4, 0.4, 0.4) });
    y = H - M - 30;
  };
  head();
  const newPage = () => { page = doc.addPage([W, H]); head(); };
  const need = (h: number) => { if (y - h < M) newPage(); };
  const title = (t: string) => { need(30); y -= 6; page.drawText(fit(t, b, 11, W - 2 * M), { x: M, y: y - 11, size: 11, font: b }); y -= 18; };
  const table = (cols: { h: string; w: number }[], rows: string[][]) => {
    const total = cols.reduce((s, c) => s + c.w, 0);
    const scale = (W - 2 * M) / total;
    const ws = cols.map((c) => c.w * scale);
    const hdr = () => {
      need(30);
      page.drawRectangle({ x: M, y: y - 14, width: W - 2 * M, height: 14, color: rgb(0.88, 0.9, 0.94) });
      let x = M;
      cols.forEach((c, i) => { page.drawText(fit(c.h, b, 8, ws[i] - 4), { x: x + 2, y: y - 10, size: 8, font: b }); x += ws[i]; });
      y -= 14;
    };
    hdr();
    rows.forEach((r, ri) => {
      if (y - 13 < M) { newPage(); hdr(); }
      if (ri % 2) page.drawRectangle({ x: M, y: y - 13, width: W - 2 * M, height: 13, color: rgb(0.96, 0.96, 0.96) });
      let x = M;
      r.forEach((v, i) => { page.drawText(fit(v, f, 8, ws[i] - 4), { x: x + 2, y: y - 9.5, size: 8, font: f }); x += ws[i]; });
      y -= 13;
    });
    y -= 6;
  };

  title('1. Cutting plan (section / bar wise)');
  if (!sections.length) { page.drawText('Nothing planned.', { x: M, y: y - 10, size: 9, font: f }); y -= 16; }
  for (const s of sections) {
    title(`${s.section} - ${s.barsLeft} bar(s), ${s.balancePcs} pcs`);
    const rows: string[][] = [];
    for (const bar of s.bars)
      for (const c of bar.cards)
        for (const l of c.lines) rows.push([`${bar.barLengthMm} (${bar.barType})`, `${c.cardNo}${c.approved ? '' : ' *'}`, c.pattern, String(c.barsLeft), l.order, l.markNo, String(l.cutLengthMm), String(l.balance)]);
    table([{ h: 'Bar mm', w: 70 }, { h: 'Card', w: 70 }, { h: 'Pattern', w: 120 }, { h: 'Bars left', w: 40 }, { h: 'Order', w: 70 }, { h: 'Mark', w: 70 }, { h: 'Cut mm', w: 45 }, { h: 'Pcs', w: 35 }], rows);
  }
  if (sections.some((s) => s.bars.some((bar) => bar.cards.some((c) => !c.approved)))) { need(14); page.drawText('* card approval pending', { x: M, y: y - 8, size: 7, font: f }); y -= 14; }

  plans.forEach((p, i) => {
    const ready = p.lines.filter((l) => l.ready > 0).sort((a, c) => a.order.localeCompare(c.order) || a.markNo.localeCompare(c.markNo));
    title(`${i + 2}. ${p.stage} - ${ready.length} line(s), ${ready.reduce((s, l) => s + l.ready, 0)} pcs ready`);
    if (!ready.length) { need(16); page.drawText('Nothing ready at this stage.', { x: M, y: y - 10, size: 9, font: f }); y -= 16; return; }
    table([{ h: 'Order', w: 70 }, { h: 'Mark', w: 75 }, { h: 'Section', w: 110 }, { h: 'Length mm', w: 50 }, { h: 'Ready pcs', w: 45 }, { h: 'Balance', w: 45 }, { h: 'Card', w: 75 }, { h: 'Done', w: 40 }],
      ready.map((l) => [l.order, l.markNo, l.section, String(l.cutLengthMm), String(l.ready), String(l.balance), l.cardNo, '']));
  });
  return doc.save();
}
