// Pieces planned again although already cut (Puja 25-12-2026). Pure – tests/doubleCut.test.ts.
export interface OpenLine { id: number; mark: string; planned: number; made: number; draft: boolean }

/** Pcs to take off each open draft line so that cut on any card + still open = BOM at most; lines in the order given. */
export function takeExcess(lines: OpenLine[], cutAll: Map<string, number>, bomQty: Map<string, number | null>): Map<number, number> {
  const out = new Map<number, number>();
  for (const mark of new Set(lines.map((l) => l.mark))) {
    const qty = bomQty.get(mark);
    if (qty === null || qty === undefined) continue;
    const mine = lines.filter((l) => l.mark === mark);
    let over = (cutAll.get(mark) ?? 0) + mine.reduce((a, l) => a + Math.max(0, l.planned - l.made), 0) - qty;
    for (const l of mine) {
      const n = l.draft ? Math.min(Math.max(0, l.planned - l.made), over) : 0;
      if (n <= 0) continue;
      out.set(l.id, n);
      over -= n;
    }
  }
  return out;
}

/** Bars of the pattern really needed for the pieces left; `short` = pcs per line the bars never covered. */
export function fitPattern(pattern: { bars: number; cuts: number[]; scrapMm?: number; scrapPct?: number }[], need: { id: number; len: number; pcs: number }[]) {
  const left = new Map<number, number>();
  for (const n of need) left.set(n.len, (left.get(n.len) ?? 0) + n.pcs);
  const kept: { bars: number; cuts: number[]; scrapMm?: number; scrapPct?: number }[] = [];
  for (const p of pattern) {
    let bars = 0;
    while (bars < p.bars && p.cuts.some((x) => (left.get(x) ?? 0) > 0)) {
      for (const x of p.cuts) left.set(x, (left.get(x) ?? 0) - 1);
      bars++;
    }
    if (!bars) continue;
    const same = kept.find((k) => k.cuts.join('+') === p.cuts.join('+'));
    if (same) same.bars += bars;
    else kept.push({ bars, cuts: p.cuts, ...(p.scrapMm !== undefined ? { scrapMm: p.scrapMm } : {}), ...(p.scrapPct !== undefined ? { scrapPct: p.scrapPct } : {}) });
  }
  const short = new Map<number, number>();
  for (const n of [...need].reverse()) {
    const miss = Math.min(Math.max(0, left.get(n.len) ?? 0), n.pcs);
    if (miss > 0) { short.set(n.id, miss); left.set(n.len, left.get(n.len)! - miss); }
  }
  return { pattern: kept, bars: kept.reduce((a, p) => a + p.bars, 0), short };
}

/** Card the cutting entry belongs on when this line has no balance left for it; null = book here. */
export function entryBelongsOn(line: { status: string; planned: number; made: number }, qty: number, others: { cardNo: string; balance: number }[]): string | null {
  if (qty <= 0) return null;
  const here = line.status === 'OPEN' ? Math.max(0, line.planned - line.made) : 0;
  if (qty <= here) return null;
  return others.find((o) => o.balance > 0)?.cardNo ?? null;
}
