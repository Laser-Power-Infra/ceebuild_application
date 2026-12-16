// Merged cutting plan over all indents whose purchase order has not gone (rule 260, Puja 16-12-2026: "weekly basis pr indents
// club karke lengths shuffle … agar ek order mein 4 m aur doosre mein 2 m hai to club karke indent"; "create a merged plan ka
// option bhi"). Pure part – tests/mergedPlan.test.ts. Pieces carry their indent no. + mark, so every cut keeps its order.
import { planIndent, type BarPattern, type CutSettings, type IndentPlan, type PlanPiece, type SectionInfo } from '@/lib/planning/cutting';

export interface IndentPart { indentNo: string; sectionKey: string; sectionLabel: string; kgPerM: number; patterns: BarPattern[] }
export interface MergedCut { indentNo: string; markNo: string; lengthMm: number }
/** `home` = the indent the bar is bought on (the one with most mm on it). */
export interface MergedBar { barLengthMm: number; count: number; cuts: MergedCut[]; offcutMm: number; home?: string }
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
  return { sectionKey, section: sectionLabel, indents: [...new Set(parts.map((p) => p.indentNo))], beforeBars: before.bars, beforeKg: r1(before.kg), afterBars: best.reduce((t, b) => t + b.count, 0), afterKg: r1(bestKg), savedKg: r1(before.kg - bestKg), merged, bars: groupByIndent(best) };
}

/**
 * Same bars, same cuts: pieces of one length are dealt again so that as many bars as possible carry one indent only –
 * a bar is shared by two orders only where that is what saves it. Each bar gets its home indent.
 */
export function groupByIndent(bars: MergedBar[]): MergedBar[] {
  const left = new Map<string, Map<number, { markNo: string; n: number }[]>>(); // indent -> length -> marks
  const pats = new Map<string, { barLengthMm: number; offcutMm: number; lens: number[]; n: number }>();
  for (const b of bars) {
    const lens = b.cuts.map((c) => c.lengthMm).sort((x, y) => y - x);
    const k = `${b.barLengthMm}|${lens.join(',')}`;
    const p = pats.get(k) ?? { barLengthMm: b.barLengthMm, offcutMm: b.offcutMm, lens, n: 0 };
    p.n += b.count;
    pats.set(k, p);
    for (const c of b.cuts) {
      const byLen = left.get(c.indentNo) ?? left.set(c.indentNo, new Map()).get(c.indentNo)!;
      const ms = byLen.get(c.lengthMm) ?? byLen.set(c.lengthMm, []).get(c.lengthMm)!;
      const m = ms.find((x) => x.markNo === c.markNo);
      if (m) m.n += b.count;
      else ms.push({ markNo: c.markNo, n: b.count });
    }
  }
  const avail = (no: string, len: number) => (left.get(no)?.get(len) ?? []).reduce((t, m) => t + m.n, 0);
  const take = (no: string, len: number): MergedCut => {
    const m = left.get(no)!.get(len)!.find((x) => x.n > 0)!;
    m.n--;
    return { indentNo: no, markNo: m.markNo, lengthMm: len };
  };
  const indents = [...left.keys()];
  const out = new Map<string, MergedBar>();
  const push = (p: { barLengthMm: number; offcutMm: number }, home: string, cuts: MergedCut[]) => {
    const k = `${p.barLengthMm}|${home}|${cuts.map((c) => `${c.indentNo}${SEP}${c.markNo}${SEP}${c.lengthMm}`).join(',')}`;
    const b = out.get(k);
    if (b) b.count++;
    else out.set(k, { barLengthMm: p.barLengthMm, offcutMm: p.offcutMm, count: 1, cuts, home });
  };
  const list = [...pats.values()].sort((a, b) => b.lens.length - a.lens.length || b.n - a.n);
  for (const p of list) {
    const per = new Map<number, number>();
    for (const l of p.lens) per.set(l, (per.get(l) ?? 0) + 1);
    for (const no of indents)
      while (p.n > 0 && [...per].every(([l, n]) => avail(no, l) >= n)) {
        push(p, no, p.lens.map((l) => take(no, l)));
        p.n--;
      }
  }
  for (const p of list)
    for (; p.n > 0; p.n--) {
      const mm = (no: string) => {
        const used = new Map<number, number>();
        let t = 0;
        for (const l of p.lens) if (avail(no, l) > (used.get(l) ?? 0)) { used.set(l, (used.get(l) ?? 0) + 1); t += l; }
        return t;
      };
      const order = indents.map((no) => ({ no, t: mm(no) })).sort((a, b) => b.t - a.t).map((x) => x.no);
      push(p, order[0], p.lens.map((l) => take(order.find((no) => avail(no, l) > 0)!, l)));
    }
  return [...out.values()].sort((a, b) => b.barLengthMm - a.barLengthMm || b.count - a.count);
}

export interface ClubShare {
  indentNo: string;
  lines: { barLengthMm: number; bars: number; marks: string[] }[];
  /** Own cuts on own bars; forOthers = pieces of another indent cut from the same bar. */
  patterns: { barLengthMm: number; count: number; offcutMm: number; cuts: { markNo: string; lengthMm: number }[]; forOthers: MergedCut[] }[];
  /** Pieces of this indent that come from a bar bought on another indent. */
  fromOthers: { homeIndent: string; markNo: string; lengthMm: number; pcs: number }[];
}

/** What each indent buys and gets once the section is clubbed: every bar is bought on exactly one indent. */
export function clubShares(s: Pick<MergedSection, 'indents' | 'bars'>): ClubShare[] {
  return s.indents.map((indentNo) => {
    const mine = s.bars.filter((b) => b.home === indentNo);
    const lines = new Map<number, { bars: number; marks: Set<string> }>();
    for (const b of mine) {
      const l = lines.get(b.barLengthMm) ?? { bars: 0, marks: new Set<string>() };
      l.bars += b.count;
      for (const c of b.cuts) if (c.indentNo === indentNo) l.marks.add(c.markNo);
      lines.set(b.barLengthMm, l);
    }
    const from = new Map<string, ClubShare['fromOthers'][number]>();
    for (const b of s.bars)
      if (b.home !== indentNo)
        for (const c of b.cuts)
          if (c.indentNo === indentNo) {
            const k = `${b.home}|${c.markNo}|${c.lengthMm}`;
            const f = from.get(k) ?? { homeIndent: b.home!, markNo: c.markNo, lengthMm: c.lengthMm, pcs: 0 };
            f.pcs += b.count;
            from.set(k, f);
          }
    return {
      indentNo,
      lines: [...lines].sort((a, b) => b[0] - a[0]).map(([barLengthMm, l]) => ({ barLengthMm, bars: l.bars, marks: [...l.marks] })),
      patterns: mine.map((b) => ({ barLengthMm: b.barLengthMm, count: b.count, offcutMm: b.offcutMm, cuts: b.cuts.filter((c) => c.indentNo === indentNo).map((c) => ({ markNo: c.markNo, lengthMm: c.lengthMm })), forOthers: b.cuts.filter((c) => c.indentNo !== indentNo) })),
      fromOthers: [...from.values()],
    };
  });
}

/** The indent's section was planned on the lengths its supplier has in stock (supplierLengths.ts) – never reshuffled. */
export const onSupplierLengths = (warnings: string[] | undefined, label: string) =>
  (warnings ?? []).some((w) => /planned on the supplier's available lengths/i.test(w) && w.toLowerCase().replace(/\s+/g, '').startsWith(`${label.toLowerCase().replace(/\s+/g, '')}:`));

/** "IND-10-3 TOP 4000 + IND-9-1 CL 2000" */
export const barText = (b: MergedBar) => {
  const by = new Map<string, number>();
  for (const c of b.cuts) by.set(`${c.indentNo} ${c.markNo} ${c.lengthMm}`, (by.get(`${c.indentNo} ${c.markNo} ${c.lengthMm}`) ?? 0) + 1);
  return [...by].map(([t, n]) => (n > 1 ? `${n} x ${t}` : t)).join(' + ');
};

/** Bars to buy per length. */
export const buyList = (s: MergedSection) => [...s.bars.reduce((m, b) => m.set(b.barLengthMm, (m.get(b.barLengthMm) ?? 0) + b.count), new Map<number, number>())].sort((a, b) => b[0] - a[0]).map(([lengthMm, bars]) => ({ lengthMm, bars }));
