// Cuts typed on a daily plan line (Puja 16-12-2026, ISMC 75x40 balance plan): the Remarks of the line say how every bar is
// cut – "CUT 3x1476 + 17x75" – and the card is written with that pattern instead of the automatic nesting. Pieces are taken
// from the open BOM balance only, in the usual priority order; a length with no balance left is simply not cut.

import { consumedMm } from './lotMapping';
import { sortOpen, type BarPatternOut, type CutPlanOut, type CutSettingsLite, type CutTag, type OpenLine } from './dailyPlan';

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Lengths of one bar from "CUT 3x1476 + 17x75" (longest first); null = the remark is no typed cut. */
export function parseTypedCut(remark: string | null | undefined): number[] | null {
  const m = /^\s*CUT\s*:?\s+(\d+\s*[x×*]\s*\d+(?:\s*\+\s*\d+\s*[x×*]\s*\d+)*)\s*$/i.exec(String(remark ?? ''));
  if (!m) return null;
  const out: number[] = [];
  for (const p of m[1].split('+')) {
    const [q, len] = p.split(/[x×*]/).map((v) => Number(v.trim()));
    if (!(q > 0 && q <= 500 && len > 0)) return null;
    for (let i = 0; i < q; i++) out.push(len);
  }
  return out.sort((a, b) => b - a);
}

/** Problem with a typed cut on this bar, or null. */
export function typedCutProblem(barMm: number, cuts: number[], s: CutSettingsLite): string | null {
  const need = consumedMm(cuts, s.kerfMm) + s.endAllowanceMm;
  return need > barMm ? `the typed cut needs ${need} mm with ${s.kerfMm} mm per cut, the bar is ${barMm} mm` : null;
}

/** Bars cut as typed, filled with the open pieces of those lengths (priority order). */
export function typedCutPlan(barMm: number, bars: number, lines: OpenLine[], cuts: number[], s: CutSettingsLite): CutPlanOut {
  const left = sortOpen(lines).filter((l) => l.open > 0).map((l) => ({ l, open: l.open }));
  const alloc = new Map<string, number>();
  const groups = new Map<string, BarPatternOut>();
  let used = 0;
  let scrapSum = 0;
  for (let b = 0; b < bars; b++) {
    const tags: CutTag[] = [];
    for (const len of cuts) {
      const x = left.find((y) => y.open > 0 && y.l.lengthMm === len);
      if (!x) continue;
      x.open--;
      alloc.set(x.l.key, (alloc.get(x.l.key) ?? 0) + 1);
      tags.push({ lengthMm: len, orderId: x.l.orderId, poNumber: x.l.poNumber, markNo: x.l.markNo, key: x.l.key });
    }
    if (!tags.length) break;
    used++;
    const lens = tags.map((t) => t.lengthMm);
    const scrap = Math.max(0, barMm - s.endAllowanceMm - consumedMm(lens, s.kerfMm));
    scrapSum += scrap;
    const k = tags.map((t) => `${t.lengthMm}:${t.key}`).join('|');
    const g = groups.get(k);
    if (g) g.bars++;
    else groups.set(k, { cuts: lens, tags, bars: 1, scrapMm: scrap, scrapPct: r2((scrap / barMm) * 100) });
  }
  return { patterns: [...groups.values()], alloc, barsUsed: used, barsIdle: bars - used, pieces: [...alloc.values()].reduce((a, n) => a + n, 0), scrapPct: used ? r2((scrapSum / (used * barMm)) * 100) : 0 };
}
