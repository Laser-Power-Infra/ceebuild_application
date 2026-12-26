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

/** Text broken into lines that fit the column – nothing is cut off (Puja 22-12-2026: mark nos. ended in ".."). */
export function wrapCell(text: string, font: PDFFont, size: number, width: number): string[] {
  const out: string[] = [];
  let line = '';
  // Break after a space, "/", "-" or "+"; a longer piece is broken by letters.
  for (const part of safe(text).split(/(?<=[ /+-])/)) {
    let w = part;
    if (font.widthOfTextAtSize((line + w).trimEnd(), size) <= width) { line += w; continue; }
    if (line) out.push(line.trimEnd());
    line = '';
    while (font.widthOfTextAtSize(w.trimEnd(), size) > width && w.length > 1) {
      let k = w.length - 1;
      while (k > 1 && font.widthOfTextAtSize(w.slice(0, k), size) > width) k--;
      out.push(w.slice(0, k));
      w = w.slice(k);
    }
    line = w;
  }
  if (line.trim() || !out.length) out.push(line.trimEnd());
  return out;
}

/** "263 × (1476+1476+1476+1476)" -> "263 bars: 4x1476". */
export function shortPattern(text: string): string {
  return text.replace(/(\d+) [×x] \(([\d+]+)\)/g, (_, bars: string, cuts: string) => {
    const by = new Map<string, number>();
    for (const c of cuts.split('+')) by.set(c, (by.get(c) ?? 0) + 1);
    return `${bars} ${bars === '1' ? 'bar' : 'bars'}: ${[...by].map(([l, n]) => `${n}x${l}`).join(' + ')}`;
  }).replace(/ · /g, '; ');
}

/** All stages in one PDF; `only` = one stage's own PDF (Puja 24-12-2026: "har category ka plan alag"), its name in the heading. */
export async function stagePlanPdf(sections: SheetSection[], plans: StagePlan[], dayDdMmYyyy: string, only?: { cutting?: boolean; name: string; kgPerM?: Map<string, number> }): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const f = await doc.embedFont(StandardFonts.Helvetica);
  const b = await doc.embedFont(StandardFonts.HelveticaBold);
  let page: PDFPage = doc.addPage([W, H]);
  let y = 0;
  let pageNo = 0;
  const head = () => {
    pageNo++;
    page.drawText(safe(`Ceebuild - ${only ? `${only.name} plan` : 'Daily plan'} ${dayDdMmYyyy}`), { x: M, y: H - M - 12, size: 13, font: b });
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
      const cells = r.map((v, i) => wrapCell(v, f, 8, ws[i] - 4));
      const h = 4 + 9 * Math.max(...cells.map((c) => c.length));
      if (y - h < M) { newPage(); hdr(); }
      if (ri % 2) page.drawRectangle({ x: M, y: y - h, width: W - 2 * M, height: h, color: rgb(0.96, 0.96, 0.96) });
      let x = M;
      cells.forEach((c, i) => { c.forEach((t, k) => page.drawText(t, { x: x + 2, y: y - 9.5 - 9 * k, size: 8, font: f })); x += ws[i]; });
      y -= h;
    });
    y -= 6;
  };

  if (!only || only.cutting) {
  title(`${only ? '' : '1. '}Cutting plan (section / bar wise)`);
  if (!sections.length) { page.drawText('Nothing planned.', { x: M, y: y - 10, size: 9, font: f }); y -= 16; }
  // Puja 26-12-2026 ("actually kya katna baaki hai, major kya hai – priority cutting plan mein wahi daal do"): first the
  // balance to cut by order and section, heaviest first, so the factory sees what matters before the bar-wise detail.
  if (sections.length) {
    const agg = balanceByOrderSection(sections, only?.kgPerM);
    title('Priority - balance to cut (order / section wise, heaviest first)');
    table([{ h: 'Order', w: 60 }, { h: 'Section', w: 120 }, { h: 'Pcs to cut', w: 60 }, { h: 'Weight (MT)', w: 60 }, { h: 'Share of order', w: 60 }],
      agg.map((r) => [r.order, r.section, String(r.pcs), r.kg === null ? '-' : (r.kg / 1000).toFixed(2), r.share === null ? '-' : `${r.share}%`]));
  }
  for (const s of sections) {
    title(`${s.section} - ${s.barsLeft} bar(s), ${s.balancePcs} pcs`);
    const rows: string[][] = [];
    for (const bar of s.bars)
      for (const c of bar.cards)
        for (const [k, l] of c.lines.entries()) rows.push([...(k ? ['', '', '', ''] : [`${bar.barLengthMm} (${bar.barType})`, `${c.cardNo}${c.approved ? '' : ' *'}`, shortPattern(c.pattern), String(c.barsLeft)]), l.order, l.markNo, String(l.cutLengthMm), String(l.balance)]);
    table([{ h: 'Bar mm', w: 62 }, { h: 'Card', w: 66 }, { h: 'Pattern', w: 122 }, { h: 'Bars left', w: 38 }, { h: 'Order', w: 36 }, { h: 'Mark', w: 132 }, { h: 'Cut mm', w: 36 }, { h: 'Pcs', w: 30 }], rows);
  }
  if (sections.some((s) => s.bars.some((bar) => bar.cards.some((c) => !c.approved)))) { need(14); page.drawText('* plan not released yet', { x: M, y: y - 8, size: 7, font: f }); y -= 14; }
  }

  plans.forEach((p, i) => {
    const ready = p.lines.filter((l) => l.ready > 0).sort((a, c) => a.order.localeCompare(c.order) || a.markNo.localeCompare(c.markNo));
    title(`${only ? '' : `${i + 2}. `}${p.stage} - ${ready.length} line(s), ${ready.reduce((s, l) => s + l.ready, 0)} pcs ready`);
    if (!ready.length) { need(16); page.drawText('Nothing ready at this stage.', { x: M, y: y - 10, size: 9, font: f }); y -= 16; return; }
    table([{ h: 'Order', w: 40 }, { h: 'Mark', w: 135 }, { h: 'Section', w: 90 }, { h: 'Length mm', w: 48 }, { h: 'Ready pcs', w: 45 }, { h: 'Balance', w: 42 }, { h: 'Card', w: 68 }, { h: 'Done', w: 42 }],
      ready.map((l) => [l.order, l.markNo, l.section, String(l.cutLengthMm), String(l.ready), String(l.balance), l.cardNo, '']));
  });
  return doc.save();
}

/** Balance to cut per order + section (pcs and kg = pcs x cut length x kg/m), heaviest first. Pure. */
export function balanceByOrderSection(sections: SheetSection[], kgPerM?: Map<string, number>) {
  const m = new Map<string, { order: string; section: string; pcs: number; kg: number | null }>();
  for (const s of sections) {
    const kgm = kgPerM?.get(s.sectionKey) ?? null;
    for (const bar of s.bars) for (const c of bar.cards) for (const l of c.lines) {
      if (l.balance <= 0) continue;
      const k = `${l.order}|${s.section}`;
      const r = m.get(k) ?? { order: l.order, section: s.section, pcs: 0, kg: kgm === null ? null : 0 };
      r.pcs += l.balance;
      if (r.kg !== null && kgm !== null) r.kg += (l.balance * l.cutLengthMm * kgm) / 1000;
      m.set(k, r);
    }
  }
  const rows = [...m.values()];
  const orderKg = new Map<string, number>();
  for (const r of rows) orderKg.set(r.order, (orderKg.get(r.order) ?? 0) + (r.kg ?? 0));
  return rows
    .map((r) => ({ ...r, kg: r.kg === null ? null : Math.round(r.kg), share: r.kg !== null && (orderKg.get(r.order) ?? 0) > 0 ? Math.round((100 * r.kg) / (orderKg.get(r.order) ?? 1)) : null }))
    .sort((a, b) => (b.kg ?? -1) - (a.kg ?? -1) || b.pcs - a.pcs);
}
