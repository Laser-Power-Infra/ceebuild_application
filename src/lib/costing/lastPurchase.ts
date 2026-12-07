// Bought-out rate from the last purchase (Puja 07-12-2026, CEE-000545: "danger board purchase item m jaega last
// purchase k basis pr us trh k items ka cost uthao master m"). Pure helpers: search words and the per-piece rate of a
// Tally purchase / PO line (tests/lastPurchase.test.ts).

const STOP = new Set(['WITH', 'FOR', 'OF', 'THE', 'AND', 'COMPLETE', 'SUPPLY', 'SET', 'SETS', 'NOS', 'NO', 'PCS', 'ALONG', 'ALONGWITH', 'TYPE']);

/** Search words of an item name: upper-case, 2+ characters, filler words dropped. */
export function purchaseWords(term: string | null | undefined): string[] {
  return [...new Set(String(term ?? '').toUpperCase().split(/[^A-Z0-9]+/).filter((w) => w.length >= 2 && !STOP.has(w)))].slice(0, 6);
}

/** A unit that is one piece / one set (a bought-out rate is Rs per no.). */
export function isPerPieceUnit(uom: string | null | undefined): boolean {
  return /^(NOS?|NUMBERS?|PCS?|PIECES?|SETS?|EA|EACH|UNITS?)$/.test(String(uom ?? '').toUpperCase().replace(/[^A-Z]/g, ''));
}

/** Rate of a line: the rate as booked, else amount / qty. */
export function lineRate(rate: number | null, amount: number | null, qty: number | null): number | null {
  if (rate !== null && rate > 0) return Math.round(rate * 100) / 100;
  if (amount !== null && qty !== null && qty > 0 && amount > 0) return Math.round((amount / qty) * 100) / 100;
  return null;
}
