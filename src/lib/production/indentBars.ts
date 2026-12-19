// Cutting plan on the issued indent's bars (Puja 19-12-2026): pieces still to come from new RM are planned on the
// indent's own bar patterns (bar length, cuts per bar), so the cutting plan shows the indent's lengths before receipt.

export type IndentBarPattern = { sectionKey: string; barLengthMm: number; count: number; offcutMm: number; cuts: { markNo: string; lengthMm: number }[] };

/** Bar patterns of an issued indent that are bought new (custom / standard / over-length; store bars are planned in step 1). */
export function newRmPatterns(plan: unknown): IndentBarPattern[] {
  const pats = (plan as { patterns?: (IndentBarPattern & { lineType?: string })[] } | null)?.patterns ?? [];
  return pats.filter((p) => p.lineType !== 'STOCK' && p.count > 0 && Array.isArray(p.cuts) && p.cuts.length > 0);
}

/**
 * Puts the order's pieces still to come from new RM on the indent's bar patterns (same mark and cut length), pattern by
 * pattern; a pattern takes as many bars as its pieces still need. Pieces no pattern holds (BOM changed since the indent)
 * are returned in rest.
 */
export function fitOnIndentBars<T extends { markNo: string; lengthMm: number; qty: number }>(pieces: T[], patterns: IndentBarPattern[]) {
  const left = new Map<string, number>();
  for (const p of pieces) left.set(`${p.markNo}|${p.lengthMm}`, (left.get(`${p.markNo}|${p.lengthMm}`) ?? 0) + p.qty);
  const jobs: { barLengthMm: number; bars: number; offcutMm: number; pattern: number[]; lines: { markNo: string; lengthMm: number; qty: number }[] }[] = [];
  for (const pat of patterns) {
    const per = new Map<string, number>();
    for (const c of pat.cuts) per.set(`${c.markNo}|${c.lengthMm}`, (per.get(`${c.markNo}|${c.lengthMm}`) ?? 0) + 1);
    // Bars needed = the most any of its marks still needs, never more than the indent bought.
    let bars = 0;
    for (const [k, n] of per) bars = Math.max(bars, Math.ceil((left.get(k) ?? 0) / n));
    bars = Math.min(bars, pat.count);
    if (bars <= 0) continue;
    const lines: { markNo: string; lengthMm: number; qty: number }[] = [];
    for (const [k, n] of per) {
      const q = Math.min(left.get(k) ?? 0, n * bars);
      if (q <= 0) continue;
      left.set(k, (left.get(k) ?? 0) - q);
      const [markNo, len] = k.split('|');
      lines.push({ markNo, lengthMm: Number(len), qty: q });
    }
    if (lines.length) jobs.push({ barLengthMm: pat.barLengthMm, bars, offcutMm: pat.offcutMm ?? 0, pattern: pat.cuts.map((c) => c.lengthMm), lines });
  }
  const rest: T[] = [];
  for (const p of pieces) {
    const k = `${p.markNo}|${p.lengthMm}`;
    const q = Math.min(p.qty, left.get(k) ?? 0);
    if (q > 0) {
      rest.push({ ...p, qty: q });
      left.set(k, (left.get(k) ?? 0) - q);
    }
  }
  return { jobs, rest };
}
