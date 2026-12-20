// Rule 286: how many bars of one length an order's open pieces still need (pure, tested in tests/barsNeeded.test.ts).

/** Bars of `lengthMm` the open pieces need (first fit, longest first), up to `cap`. */
export function barsNeeded(pieces: { len: number; open: number }[], lengthMm: number, endAllowanceMm: number, kerfMm: number, cap: number): number {
  const usable = lengthMm - endAllowanceMm;
  const left = pieces.filter((p) => p.open > 0 && p.len <= usable).map((p) => ({ ...p })).sort((a, b) => b.len - a.len);
  let bars = 0;
  while (bars < cap && left.some((p) => p.open > 0)) {
    let rem = usable;
    let n = 0;
    for (const p of left) {
      while (p.open > 0 && rem >= p.len + (n ? kerfMm : 0)) {
        rem -= p.len + (n ? kerfMm : 0);
        p.open--;
        n++;
      }
    }
    if (!n) break;
    bars++;
  }
  return bars;
}

/** Scrap % of ONE bar of `lengthMm` cut with these open pieces (first fit, longest first); null = no piece fits. */
export function scrapOnBar(pieces: { len: number; open: number }[], lengthMm: number, endAllowanceMm: number, kerfMm: number): number | null {
  const usable = lengthMm - endAllowanceMm;
  const left = pieces.filter((p) => p.open > 0 && p.len <= usable).map((p) => ({ ...p })).sort((a, b) => b.len - a.len);
  let rem = usable;
  let n = 0;
  for (const p of left) {
    while (p.open > 0 && rem >= p.len + (n ? kerfMm : 0)) {
      rem -= p.len + (n ? kerfMm : 0);
      p.open--;
      n++;
    }
  }
  if (!n) return null;
  return Math.round(((lengthMm - (usable - rem)) / lengthMm) * 1000) / 10;
}
