/**
 * RM indent on the bar lengths a supplier has in stock (Puja 16-12-2026, KESCo N926Y-00023: Aanchal has Flat 50x6 in
 * 6100 (limited) and 5900 mm; its 6100 mm angle is not taken). The pieces of a section are nested only on the lengths
 * given – each new bar is the length + cutting that wastes least, longest pieces first, the rest of the bar filled with
 * the longest pieces that still fit. Measured lengths: no plus allowance is counted. Pure; tests/supplierLengths.test.ts.
 */
import type { BarPattern, Cut, IndentLine, IndentPlan, PlanPiece, SectionInfo, SectionSummary } from '@/lib/planning/cutting';

export interface SupplierLength {
  lengthMm: number;
  /** Bars the supplier has; null = not limited. */
  maxBars: number | null;
}

/** "Flat 50x6 @ 6100 x 1435 | Flat 50x6 @ 5900" -> section -> lengths. Throws on a part it cannot read. */
export function parseSupplierLengths(text: string): Map<string, SupplierLength[]> {
  const out = new Map<string, SupplierLength[]>();
  for (const part of text.split('|').map((x) => x.trim()).filter(Boolean)) {
    const m = /^(.+?)\s*@\s*(\d+)(?:\s*x\s*(\d+))?$/i.exec(part);
    if (!m || !(Number(m[2]) > 0) || m[3] === '0') throw new Error(`Supplier length not readable: "${part}" (write: Flat 50x6 @ 6100 x 1435)`);
    out.set(m[1].trim(), [...(out.get(m[1].trim()) ?? []), { lengthMm: Number(m[2]), maxBars: m[3] ? Number(m[3]) : null }]);
  }
  return out;
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;
const r1 = (n: number) => Math.round(n * 10) / 10;

export function nestOnSupplierLengths(pieces: PlanPiece[], lengths: SupplierLength[], kerfMm: number): { bars: { lengthMm: number; cuts: Cut[]; usedMm: number }[]; unplaced: PlanPiece[] } {
  const left = pieces.filter((p) => p.qty > 0).map((p) => ({ ...p })).sort((a, b) => b.lengthMm - a.lengthMm || a.markNo.localeCompare(b.markNo));
  const avail = new Map(lengths.map((l) => [l.lengthMm, l.maxBars ?? Infinity]));
  const bars: { lengthMm: number; cuts: Cut[]; usedMm: number }[] = [];
  const unplaced: PlanPiece[] = [];
  const fill = (len: number) => {
    const cuts: { i: number; n: number }[] = [];
    let used = 0;
    left.forEach((p, i) => {
      if (p.qty <= 0) return;
      const n = Math.min(p.qty, Math.floor((len - used + (used ? 0 : kerfMm)) / (p.lengthMm + kerfMm)));
      if (n > 0) {
        cuts.push({ i, n });
        used += n * p.lengthMm + (n - (used ? 0 : 1)) * kerfMm;
      }
    });
    return { cuts, used };
  };
  for (let guard = 0; guard < 200_000; guard++) {
    const first = left.findIndex((p) => p.qty > 0);
    if (first < 0) break;
    let best: { len: number; cuts: { i: number; n: number }[]; used: number } | null = null;
    for (const [len, n] of avail) {
      if (n <= 0 || left[first].lengthMm > len) continue;
      const f = fill(len);
      if (!best || f.used / len > best.used / best.len) best = { len, ...f };
    }
    if (!best) {
      unplaced.push({ ...left[first] });
      left[first].qty = 0;
      continue;
    }
    avail.set(best.len, avail.get(best.len)! - 1);
    const cuts: Cut[] = [];
    for (const c of best.cuts) {
      left[c.i].qty -= c.n;
      for (let k = 0; k < c.n; k++) cuts.push({ markNo: left[c.i].markNo, lengthMm: left[c.i].lengthMm });
    }
    bars.push({ lengthMm: best.len, cuts, usedMm: best.used });
  }
  return { bars, unplaced };
}

/** The plan with one section's new bars replaced by bars of the supplier's lengths (store bars already on it are kept). */
export function replanSection(plan: IndentPlan, pieces: PlanPiece[], sectionKey: string, info: SectionInfo, lengths: SupplierLength[], kerfMm: number): { plan: IndentPlan; unplaced: PlanPiece[] } {
  const stock = plan.patterns.filter((p) => p.sectionKey === sectionKey && p.lineType === 'STOCK');
  const onStock = new Map<string, number>();
  for (const p of stock) for (const c of p.cuts) onStock.set(`${c.markNo}|${c.lengthMm}`, (onStock.get(`${c.markNo}|${c.lengthMm}`) ?? 0) + p.count);
  const need = pieces
    .filter((p) => p.sectionKey === sectionKey)
    .map((p) => {
      const k = `${p.markNo}|${p.lengthMm}`;
      const take = Math.min(p.qty, onStock.get(k) ?? 0);
      onStock.set(k, (onStock.get(k) ?? 0) - take);
      return { ...p, qty: p.qty - take };
    });
  const { bars, unplaced } = nestOnSupplierLengths(need, lengths, kerfMm);
  const patterns = new Map<string, BarPattern>();
  for (const b of bars) {
    const k = `${b.lengthMm}|${b.cuts.map((c) => `${c.markNo}:${c.lengthMm}`).join(',')}`;
    const cur = patterns.get(k);
    if (cur) cur.count++;
    else patterns.set(k, { sectionKey, sectionLabel: info.label, barLengthMm: b.lengthMm, lineType: 'CUSTOM', cuts: b.cuts, count: 1, offcutMm: b.lengthMm - b.usedMm });
  }
  const lines: IndentLine[] = lengths.flatMap((l) => {
    const mine = bars.filter((b) => b.lengthMm === l.lengthMm);
    if (!mine.length) return [];
    const marks = [...new Set(mine.flatMap((b) => b.cuts.map((c) => c.markNo)))];
    return [{ sectionKey, sectionLabel: info.label, barLengthMm: l.lengthMm, lineType: 'CUSTOM' as const, forMark: marks.length > 3 ? `${marks.slice(0, 3).join(', ')} +${marks.length - 3}` : marks.join(', '), piecesPerBar: null, bars: mine.length, bufferBars: 0, kgPerM: info.kgPerM, wtKg: r3((l.lengthMm / 1000) * info.kgPerM * mine.length) }];
  });
  const barWt = lines.reduce((a, l) => a + l.wtKg, 0);
  const netKg = bars.reduce((a, b) => a + b.cuts.reduce((x, c) => x + c.lengthMm, 0), 0) * (info.kgPerM / 1000);
  const summary: SectionSummary = { sectionKey, sectionLabel: info.label, bars: bars.length, bufferBars: 0, wtKg: r3(barWt), barWtKg: r3(barWt), netKg: r3(netKg), scrapKg: r3(barWt - netKg), yieldPct: barWt > 0 ? r1((netKg / barWt) * 100) : 0 };
  const sections = [...plan.sections.filter((s) => s.sectionKey !== sectionKey), summary].sort((a, b) => a.sectionKey.localeCompare(b.sectionKey));
  const sum = (f: (s: SectionSummary) => number) => sections.reduce((a, s) => a + f(s), 0);
  const tBar = sum((s) => s.barWtKg);
  const tNet = sum((s) => s.netKg);
  return {
    unplaced,
    plan: {
      ...plan,
      lines: [...plan.lines.filter((l) => l.sectionKey !== sectionKey), ...lines],
      patterns: [...plan.patterns.filter((p) => p.sectionKey !== sectionKey), ...stock, ...[...patterns.values()].sort((a, b) => b.count - a.count)],
      sections,
      totals: { bars: sum((s) => s.bars), bufferBars: sum((s) => s.bufferBars), wtKg: r3(sum((s) => s.wtKg)), barWtKg: r3(tBar), netKg: r3(tNet), scrapKg: r3(tBar - tNet), yieldPct: tBar > 0 ? r1((tNet / tBar) * 100) : 0 },
      warnings: [...plan.warnings, `${info.label}: planned on the supplier's available lengths ${lengths.map((l) => `${l.lengthMm} mm${l.maxBars ? ` (max ${l.maxBars} bars)` : ''}`).join(', ')}.`],
    },
  };
}
