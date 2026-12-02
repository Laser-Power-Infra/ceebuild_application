// Monthly MIS (agreed 01-12-2026): 9 sections, month snapshot (locked), AI commentary placeholder
// edited / approved by Puja, PDF with pdf-lib. Pure module (no server imports).

import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import { fmtFig, type Fig } from './kpis';

export const MIS_SECTIONS = [
  { key: 'headline', title: '1. Headline and commentary' },
  { key: 'sales', title: '2. Sales, contribution and profit' },
  { key: 'orderbook', title: '3. Order book' },
  { key: 'workingCapital', title: '4. Working capital and cash' },
  { key: 'profitability', title: '5. Profitability by order / client / product / state' },
  { key: 'operations', title: '6. Operations KPIs' },
  { key: 'risk', title: '7. Risk (LD, overdue, NCRs, expiries)' },
  { key: 'growth', title: '8. Growth' },
  { key: 'people', title: '9. People and review actions' },
] as const;
export type MisSectionKey = (typeof MIS_SECTIONS)[number]['key'];

export interface MisTable {
  title: string;
  head: string[];
  rows: string[][];
}
export interface MisSection {
  key: MisSectionKey;
  title: string;
  figures: Fig[];
  tables: MisTable[];
  notes: string[];
}
export interface MisData {
  month: string; // yyyy-mm
  generatedAt: string; // ISO
  sections: MisSection[];
}

/** Empty 9-section skeleton (every section present, even without data). */
export function misSkeleton(month: string, generatedAt: string): MisData {
  return { month, generatedAt, sections: MIS_SECTIONS.map((s) => ({ key: s.key, title: s.title, figures: [], tables: [], notes: [] })) };
}

export const COMMENTARY_PLACEHOLDER = '[AI commentary placeholder – draft to be written / edited and approved by Puja before the MIS is sent.]';

/** One-line headline for the WhatsApp note (n8n sends it; the app never sends). */
export function misHeadline(d: MisData): string {
  const pick = (key: MisSectionKey, label: string) => d.sections.find((s) => s.key === key)?.figures.find((f) => f.label === label);
  const parts = [pick('sales', 'Sales (T01)'), pick('sales', 'Earned profit'), pick('orderbook', 'Order book balance'), pick('workingCapital', 'Debtor days')]
    .filter((f): f is Fig => !!f)
    .map((f) => `${f.label}: ${fmtFig(f)}`);
  return `Ceebuild MIS ${monthLabel(d.month)} – ${parts.join(' · ') || 'figures pending (Tally not loaded)'}`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const monthLabel = (m: string) => `${MONTHS[Number(m.slice(5, 7)) - 1] ?? '?'} ${m.slice(0, 4)}`;

/** Text safe for the standard (WinAnsi) PDF fonts. */
export function pdfSafe(s: string): string {
  return s
    .replace(/₹/g, 'Rs ')
    .replace(/[→⇒]/g, '->')
    .replace(/[←]/g, '<-')
    .replace(/[↔]/g, '<->')
    .replace(/[≥]/g, '>=')
    .replace(/[≤]/g, '<=')
    .replace(/[×]/g, 'x')
    .replace(/[^\x09\x0A\x0D\x20-\x7E -ÿ–—‘’“”•…]/g, '?');
}

function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const out: string[] = [];
  for (const para of pdfSafe(text).split('\n')) {
    let line = '';
    for (const w of para.split(/\s+/)) {
      const t = line ? `${line} ${w}` : w;
      if (font.widthOfTextAtSize(t, size) > width && line) {
        out.push(line);
        line = w;
      } else line = t;
    }
    out.push(line);
  }
  return out;
}

/**
 * MIS PDF: cover line, then the 9 sections (figures as label / value / reason, tables, notes);
 * commentary text goes under section 1 (placeholder until Puja approves). `locked` prints the
 * snapshot status.
 */
export async function misPdf(d: MisData, opts: { commentary: string | null; commentaryApproved: boolean; locked: boolean; company: string }): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`MIS ${d.month}`);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const W = 595.28;
  const H = 841.89;
  const M = 40;
  let page: PDFPage = pdf.addPage([W, H]);
  let y = H - M;
  const ensure = (h: number) => {
    if (y - h < M) {
      page = pdf.addPage([W, H]);
      y = H - M;
    }
  };
  const text = (t: string, size = 9, f: PDFFont = font, x = M, color = rgb(0.1, 0.1, 0.12)) => {
    ensure(size + 4);
    page.drawText(pdfSafe(t), { x, y: y - size, size, font: f, color });
    y -= size + 4;
  };
  const para = (t: string, size = 9, f: PDFFont = font) => {
    for (const l of wrap(t, f, size, W - 2 * M)) text(l, size, f);
  };

  text(pdfSafe(opts.company), 14, bold);
  text(`Monthly MIS – ${monthLabel(d.month)}`, 12, bold);
  text(`Generated ${d.generatedAt.slice(0, 16).replace('T', ' ')} · ${opts.locked ? 'LOCKED snapshot' : 'DRAFT (not locked)'} · commentary ${opts.commentaryApproved ? 'approved' : 'NOT approved'}`, 8, font, M, rgb(0.35, 0.35, 0.4));
  y -= 6;

  for (const s of d.sections) {
    ensure(40);
    y -= 4;
    page.drawRectangle({ x: M, y: y - 16, width: W - 2 * M, height: 16, color: rgb(0.9, 0.93, 0.97) });
    text(s.title, 10, bold, M + 4);
    y -= 2;
    if (s.key === 'headline') para(opts.commentary?.trim() || COMMENTARY_PLACEHOLDER);
    for (const f of s.figures) {
      ensure(13);
      page.drawText(pdfSafe(f.label), { x: M + 4, y: y - 9, size: 9, font });
      page.drawText(pdfSafe(fmtFig(f)), { x: M + 230, y: y - 9, size: 9, font: bold });
      if (f.reason) page.drawText(pdfSafe(f.reason).slice(0, 70), { x: M + 340, y: y - 9, size: 7, font, color: rgb(0.45, 0.45, 0.5) });
      y -= 13;
    }
    for (const t of s.tables) {
      y -= 3;
      text(t.title, 9, bold, M + 4);
      const cols = Math.max(1, t.head.length);
      const cw = (W - 2 * M - 8) / cols;
      const row = (cells: string[], f: PDFFont) => {
        ensure(12);
        cells.forEach((c, i) => {
          let v = pdfSafe(c ?? '');
          while (v.length > 1 && f.widthOfTextAtSize(v, 7.5) > cw - 4) v = v.slice(0, -2);
          page.drawText(v, { x: M + 4 + i * cw, y: y - 8, size: 7.5, font: f });
        });
        y -= 11;
      };
      row(t.head, bold);
      if (!t.rows.length) text('No rows.', 7.5, font, M + 4);
      for (const r of t.rows.slice(0, 40)) row(r, font);
      if (t.rows.length > 40) text(`… ${t.rows.length - 40} more rows in the app.`, 7.5, font, M + 4);
    }
    for (const n of s.notes) para(`• ${n}`, 8);
  }
  return pdf.save();
}
