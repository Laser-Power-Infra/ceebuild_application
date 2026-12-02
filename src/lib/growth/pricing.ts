// Pricing intelligence (Puja 01-12-2026, 7D "Tenders and pricing intelligence"): realised price vs RM
// cost spread, competitor rates from lost enquiries, win / loss by price band / client / state / item,
// last 3 similar quotes + latest L1 on the offer screen (guidance only, never applied).
// Pure module.

export interface QuoteLine {
  docketId: number;
  docketNo: string | null;
  party: string | null;
  state: string | null;
  item: string;
  quotedOn: string; // yyyy-mm-dd
  /** Rs per kg (quote unit converted where the weight is known), null when unknown. */
  ratePerKg: number | null;
  rate: number | null;
  uom: string | null;
  outcome: 'WON' | 'LOST' | 'OPEN';
}

/** Words of an item name used for similarity (sizes kept: "ISMC 100" ≠ "ISMC 75"). */
export function itemTokens(s: string): string[] {
  const stop = new Set(['of', 'and', 'the', 'for', 'with', 'to', 'in', 'as', 'per', 'drawing', 'dwg', 'item', 'supply', 'nos', 'no', 'set', 'sets']);
  return [
    ...new Set(
      s
        .toLowerCase()
        .replace(/[×*]/g, 'x')
        .split(/[^a-z0-9.x]+/)
        .map((w) => w.replace(/^\.+|\.+$/g, ''))
        .filter((w) => w.length > 1 && !stop.has(w)),
    ),
  ];
}

/** Jaccard similarity of two item names (0..1). */
export function similarity(a: string, b: string): number {
  const x = new Set(itemTokens(a));
  const y = new Set(itemTokens(b));
  if (!x.size || !y.size) return 0;
  let inter = 0;
  for (const t of x) if (y.has(t)) inter++;
  return inter / (x.size + y.size - inter);
}

/** Last N similar quotes (score ≥ min, newest first, another docket than the current one). */
export function similarQuotes(item: string, lines: QuoteLine[], excludeDocketId: number | null, n = 3, min = 0.4): (QuoteLine & { score: number })[] {
  return lines
    .filter((l) => l.docketId !== excludeDocketId)
    .map((l) => ({ ...l, score: Math.round(similarity(item, l.item) * 100) / 100 }))
    .filter((l) => l.score >= min)
    .sort((a, b) => b.quotedOn.localeCompare(a.quotedOn) || b.score - a.score)
    .slice(0, n);
}

export interface L1Entry {
  item: string | null;
  party: string | null;
  competitor: string | null;
  l1RatePerKg: number | null;
  ourRatePerKg: number | null;
  date: string;
}
/** Latest L1 (competitor rate from a lost enquiry) for a similar item. */
export function latestL1(item: string, entries: L1Entry[], min = 0.4): (L1Entry & { score: number }) | null {
  const c = entries
    .filter((e) => e.l1RatePerKg !== null)
    .map((e) => ({ ...e, score: e.item ? similarity(item, e.item) : 0 }))
    .filter((e) => e.score >= min)
    .sort((a, b) => b.date.localeCompare(a.date));
  return c[0] ?? null;
}

/** Price band of a Rs/kg rate (growth_settings.price_band_step, e.g. 5 -> "75–80"). */
export function priceBand(ratePerKg: number | null, step: number): string {
  if (ratePerKg === null || !Number.isFinite(ratePerKg) || step <= 0) return 'Unknown';
  const lo = Math.floor(ratePerKg / step) * step;
  return `${lo}–${lo + step}`;
}

export interface WinLoss {
  key: string;
  won: number;
  lost: number;
  open: number;
  winPct: number | null;
}
/** Win / loss by a dimension (price band, client, state, item). */
export function winLossBy(lines: QuoteLine[], keyOf: (l: QuoteLine) => string): WinLoss[] {
  const m = new Map<string, WinLoss>();
  for (const l of lines) {
    const k = keyOf(l) || 'Unknown';
    const w = m.get(k) ?? { key: k, won: 0, lost: 0, open: 0, winPct: null };
    if (l.outcome === 'WON') w.won++;
    else if (l.outcome === 'LOST') w.lost++;
    else w.open++;
    m.set(k, w);
  }
  return [...m.values()]
    .map((w) => ({ ...w, winPct: w.won + w.lost > 0 ? Math.round((w.won / (w.won + w.lost)) * 1000) / 10 : null }))
    .sort((a, b) => b.won + b.lost + b.open - (a.won + a.lost + a.open));
}

export interface SpreadPoint {
  month: string;
  realisedPerKg: number | null;
  rmPerKg: number | null;
  spreadPerKg: number | null;
}
/**
 * Realised price vs RM cost spread per month: realised = Tally sales value / kg sold (T01, kg lines
 * only), RM = weighted purchase rate per kg (T05 RM lines). A month without either is "–".
 */
export function spreadByMonth(sales: { month: string; amount: number; kg: number }[], rm: { month: string; amount: number; kg: number }[]): SpreadPoint[] {
  const agg = (xs: { month: string; amount: number; kg: number }[]) => {
    const m = new Map<string, { a: number; k: number }>();
    for (const x of xs) {
      if (!(x.kg > 0)) continue;
      const c = m.get(x.month) ?? { a: 0, k: 0 };
      c.a += x.amount;
      c.k += x.kg;
      m.set(x.month, c);
    }
    return m;
  };
  const s = agg(sales);
  const r = agg(rm);
  const months = [...new Set([...s.keys(), ...r.keys()])].sort();
  return months.map((month) => {
    const sv = s.get(month);
    const rv = r.get(month);
    const realisedPerKg = sv ? Math.round((sv.a / sv.k) * 100) / 100 : null;
    const rmPerKg = rv ? Math.round((rv.a / rv.k) * 100) / 100 : null;
    return { month, realisedPerKg, rmPerKg, spreadPerKg: realisedPerKg !== null && rmPerKg !== null ? Math.round((realisedPerKg - rmPerKg) * 100) / 100 : null };
  });
}

/** Number parsed from a free-text item field ("1,250.50" -> 1250.5). */
export function num(v: string | number | null | undefined): number | null {
  if (v === null || v === undefined) return null;
  const n = typeof v === 'number' ? v : Number(String(v).replace(/,/g, '').trim());
  return Number.isFinite(n) && String(v).trim() !== '' ? n : null;
}

/** Rate per kg from a quote line: kg-unit rates as is, else rate / unit weight when known. */
export function ratePerKgOf(rate: number | null, uom: string | null, unitWtKg: number | null): number | null {
  if (rate === null) return null;
  const u = String(uom ?? '').toLowerCase();
  if (/^(kg|kgs)$/.test(u)) return rate;
  if (/^(mt|ton|tonne|t)$/.test(u)) return Math.round((rate / 1000) * 100) / 100;
  if (unitWtKg && unitWtKg > 0) return Math.round((rate / unitWtKg) * 100) / 100;
  return null;
}
