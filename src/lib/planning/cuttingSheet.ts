// One cutting plan sheet (Puja 20-12-2026): "cutting plan roz updated niklega, single sheet print view rhega; new approved plan
// usi m add hota, section type of bar wise plan m add hoga". Pure: every open card line with a balance, grouped section →
// bar (length + new bar / offcut) → card, so a newly approved plan simply appears in its section / bar group. No DB here.

import { fitPattern } from './doubleCut';

export interface SheetCardIn {
  cardNo: string;
  planNo: string;
  planStatus: string; // DRAFT | RELEASED
  validated: boolean;
  cardDate: string; // YYYY-MM-DD
  sectionKey: string;
  sectionLabel: string | null;
  barLengthMm: number;
  barSource: string | null; // plan line source (OLD_STOCK / offcut / NEW …)
  barsPlanned: number;
  pattern: { bars: number; cuts: number[] }[];
  lines: { lineId: number; order: string; markNo: string; cutLengthMm: number; planned: number; cut: number }[];
}

export interface SheetLine { order: string; markNo: string; cutLengthMm: number; planned: number; cut: number; balance: number }
export interface SheetCard { cardNo: string; planNo: string; cardDate: string; approved: boolean; pattern: string; barsPlanned: number; barsLeft: number; lines: SheetLine[]; balancePcs: number }
export interface SheetBar { barLengthMm: number; barType: 'Offcut / old stock' | 'New bar'; cards: SheetCard[]; barsLeft: number; balancePcs: number }
export interface SheetSection { sectionKey: string; section: string; bars: SheetBar[]; barsLeft: number; balancePcs: number }

export function barTypeOf(source: string | null | undefined): SheetBar['barType'] {
  return /old|offcut|stock|reserved/i.test(source ?? '') && !/new/i.test(source ?? '') ? 'Offcut / old stock' : 'New bar';
}

/** "2 × (1737+1737+1737+740)" style text of the card's cutting pattern. */
export function patternText(pattern: SheetCardIn['pattern']): string {
  // Same cuts on several pattern rows are one row on the sheet (bars added), largest first.
  const by = new Map<string, number>();
  for (const p of pattern) if (p.bars > 0 && p.cuts.length) by.set(p.cuts.join('+'), (by.get(p.cuts.join('+')) ?? 0) + p.bars);
  return [...by.entries()].sort((a, b) => b[1] - a[1]).map(([cuts, bars]) => `${bars} × (${cuts})`).join(' · ') || '–';
}

/** Bars still to cut: planned bars × share of pieces not cut yet (whole bars, never below 0). */
export function barsLeft(barsPlanned: number, planned: number, balance: number): number {
  if (planned <= 0 || barsPlanned <= 0) return 0;
  return Math.max(0, Math.ceil((barsPlanned * balance) / planned));
}

/** Bars for the pieces left, counted on the card's own pattern; a pattern that does not cover them = by share. */
function barsToCut(c: SheetCardIn, planned: number, balance: number): number {
  const fit = fitPattern(c.pattern, c.lines.map((l) => ({ id: l.lineId, len: l.cutLengthMm, pcs: Math.max(0, l.planned - l.cut) })));
  return fit.bars && !fit.short.size ? fit.bars : barsLeft(c.barsPlanned, planned, balance);
}

export function buildCuttingSheet(cards: SheetCardIn[]): SheetSection[] {
  const secs = new Map<string, SheetSection>();
  for (const c of cards) {
    const lines = c.lines.map((l) => ({ order: l.order, markNo: l.markNo, cutLengthMm: l.cutLengthMm, planned: l.planned, cut: l.cut, balance: Math.max(0, l.planned - l.cut) })).filter((l) => l.balance > 0);
    if (!lines.length) continue;
    const planned = c.lines.reduce((s, l) => s + l.planned, 0);
    const balancePcs = lines.reduce((s, l) => s + l.balance, 0);
    const card: SheetCard = { cardNo: c.cardNo, planNo: c.planNo, cardDate: c.cardDate, approved: c.planStatus === 'RELEASED', pattern: patternText(c.pattern), barsPlanned: c.barsPlanned, barsLeft: barsToCut(c, planned, balancePcs), lines: lines.sort((a, b) => b.cutLengthMm - a.cutLengthMm || a.order.localeCompare(b.order) || a.markNo.localeCompare(b.markNo)), balancePcs };
    const sec = secs.get(c.sectionKey) ?? { sectionKey: c.sectionKey, section: c.sectionLabel || c.sectionKey, bars: [], barsLeft: 0, balancePcs: 0 };
    const type = barTypeOf(c.barSource);
    let bar = sec.bars.find((b) => b.barLengthMm === c.barLengthMm && b.barType === type);
    if (!bar) sec.bars.push((bar = { barLengthMm: c.barLengthMm, barType: type, cards: [], barsLeft: 0, balancePcs: 0 }));
    bar.cards.push(card);
    bar.barsLeft += card.barsLeft;
    bar.balancePcs += balancePcs;
    sec.barsLeft += card.barsLeft;
    sec.balancePcs += balancePcs;
    secs.set(c.sectionKey, sec);
  }
  const out = [...secs.values()].sort((a, b) => a.section.localeCompare(b.section));
  for (const s of out) {
    s.bars.sort((a, b) => (a.barType === b.barType ? b.barLengthMm - a.barLengthMm : a.barType === 'Offcut / old stock' ? -1 : 1));
    for (const b of s.bars) b.cards.sort((x, y) => x.cardDate.localeCompare(y.cardDate) || x.cardNo.localeCompare(y.cardNo));
  }
  return out;
}
