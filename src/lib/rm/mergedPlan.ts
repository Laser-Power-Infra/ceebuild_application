// Merged cutting plan over all indents whose purchase order has not gone (rule 260, Puja 16-12-2026: "weekly basis pr indents
// club karke lengths shuffle … agar ek order mein 4 m aur doosre mein 2 m hai to club karke indent"; "create a merged plan ka
// option bhi"). Pure part – tests/mergedPlan.test.ts. Pieces carry their indent no. + mark, so every cut keeps its order.
import { planIndent, type BarPattern, type CutSettings, type IndentPlan, type PlanPiece, type SectionInfo } from '@/lib/planning/cutting';

export interface IndentPart { indentNo: string; sectionKey: string; sectionLabel: string; kgPerM: number; patterns: BarPattern[] }
export interface MergedCut { indentNo: string; markNo: string; lengthMm: number }
export interface MergedBar { barLengthMm: number; count: number; cuts: MergedCut[]; offcutMm: number }
export interface MergedSection {
  sectionKey: string;
  section: string;
  indents: string[];
  beforeBars: number;
  beforeKg: number;
  afterBars: number;
  afterKg: number;
  savedKg: number;
  /** True when the reshuffle is better than the separate indents; false = the separate plans are kept as they are. */
  merged: boolean;
  bars: MergedBar[];
}

const SEP = '§';
const r1 = (n: number) => Math.round(n * 10) / 10;
const kgOf = (ps: { barLengthMm: number; count: number }[], kgPerM: number) => ps.reduce((t, p) => t + (p.barLengthMm / 1000) * kgPerM * p.count, 0);

/** One section over all its open indents: the cheapest of separate, mixed lengths and standard bars. */
export function mergeSection(parts: IndentPart[], info: SectionInfo, settings: CutSettings, finish: (p: IndentPlan) => IndentPlan = (p) => p): MergedSection {
  const { sectionKey, sectionLabel, kgPerM } = parts[0];
  const own = parts.flatMap((p) => p.patterns.filter((x) => x.lineType !== 'STOCK').map((x) => ({ barLengthMm: x.barLengthMm, count: x.count, offcutMm: x.offcutMm, cuts: x.cuts.map((c) => ({ indentNo: p.indentNo, markNo: c.markNo, lengthMm: c.lengthMm })) })));
  const need = new Map<string, PlanPiece>();
  for (const b of own)
    for (const c of b.cuts) {
      const markNo = `${c.indentNo}${SEP}${c.markNo}`;
      const k = `${markNo}|${c.lengthMm}`;
      const x = need.get(k) ?? { markNo, sectionKey, lengthMm: c.lengthMm, qty: 0 };
      x.qty += b.count;
      need.set(k, x);
    }
  const before = { bars: own.reduce((t, b) => t + b.count, 0), kg: kgOf(own, kgPerM) };
  const pieces = [...need.values()];
  let best: MergedBar[] = own;
  let bestKg = before.kg;
  let merged = false;
  for (const strategy of ['MIXED', 'STANDARD'] as const) {
    let plan: IndentPlan;
    try {
      plan = finish(planIndent(pieces, { [sectionKey]: info }, settings, strategy));
    } catch {
      continue; // a length this strategy cannot place: the separate plans stay
    }
    const bars = plan.patterns.filter((p) => p.lineType !== 'STOCK');
    const made = new Map<string, number>();
    for (const b of bars) for (const c of b.cuts) made.set(`${c.markNo}|${c.lengthMm}`, (made.get(`${c.markNo}|${c.lengthMm}`) ?? 0) + b.count);
    if (pieces.some((p) => (made.get(`${p.markNo}|${p.lengthMm}`) ?? 0) < p.qty)) continue; // never short of a piece
    const kg = kgOf(bars, kgPerM);
    if (kg < bestKg - 0.05) {
      bestKg = kg;
      merged = true;
      best = bars.map((b) => ({ barLengthMm: b.barLengthMm, count: b.count, offcutMm: b.offcutMm, cuts: b.cuts.map((c) => { const [indentNo, markNo] = c.markNo.split(SEP); return { indentNo, markNo, lengthMm: c.lengthMm }; }) }));
    }
  }
  return { sectionKey, section: sectionLabel, indents: [...new Set(parts.map((p) => p.indentNo))], beforeBars: before.bars, beforeKg: r1(before.kg), afterBars: best.reduce((t, b) => t + b.count, 0), afterKg: r1(bestKg), savedKg: r1(before.kg - bestKg), merged, bars: [...best].sort((a, b) => b.barLengthMm - a.barLengthMm || b.count - a.count) };
}

/** "IND-10-3 TOP 4000 + IND-9-1 CL 2000" */
export const barText = (b: MergedBar) => {
  const by = new Map<string, number>();
  for (const c of b.cuts) by.set(`${c.indentNo} ${c.markNo} ${c.lengthMm}`, (by.get(`${c.indentNo} ${c.markNo} ${c.lengthMm}`) ?? 0) + 1);
  return [...by].map(([t, n]) => (n > 1 ? `${n} x ${t}` : t)).join(' + ');
};

/** Bars to buy per length. */
export const buyList = (s: MergedSection) => [...s.bars.reduce((m, b) => m.set(b.barLengthMm, (m.get(b.barLengthMm) ?? 0) + b.count), new Map<number, number>())].sort((a, b) => b[0] - a[0]).map(([lengthMm, bars]) => ({ lengthMm, bars }));
