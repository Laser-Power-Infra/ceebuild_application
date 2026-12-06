/**
 * Control Tower "Outstanding": the tile and the table line read one source (Tally T10 when loaded, else app invoices),
 * but cover different bills. Puja 06-12-2026: tile ₹5,15,88,724 vs line ₹2,57,66,199 – say why on the page.
 * Pure and client-safe.
 */

const inr = (n: number) => {
  const v = Math.round(n);
  const s = String(Math.abs(v));
  let last = s.slice(-3);
  let rest = s.slice(0, -3);
  if (rest) last = ',' + last;
  rest = rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',');
  return `₹${v < 0 ? '-' : ''}${rest}${last}`;
};

export interface OutstandingGapInput {
  /** Tile: every pending bill of the source. */
  tile: number;
  /** Table line: bills of the orders listed in the table (open orders, with the table's filters). */
  line: number;
  lineOrders: number;
  /** Part of the Tally receivable matched to no app order. */
  unmatched: number;
  source: 'Tally' | 'App';
  /** "Include closed orders" ticked. */
  closedIncluded: boolean;
}

/** One sentence: why the table line differs from the Outstanding tile (or that they agree). */
export function outstandingGap(x: OutstandingGapInput): string {
  const src = x.source === 'Tally' ? 'Tally T10' : 'app invoices';
  const diff = x.tile - x.line;
  if (Math.abs(diff) < 1) return `Outstanding tile = this line (${inr(x.tile)}, ${src}).`;
  const parts: string[] = [];
  const unmatched = x.source === 'Tally' ? Math.max(0, Math.min(x.unmatched, diff)) : 0;
  if (unmatched >= 1) parts.push(`${inr(unmatched)} not matched to any app order (Accounts → Tally sales ↔ orders)`);
  const rest = diff - unmatched;
  if (Math.abs(rest) >= 1) parts.push(`${inr(rest)} on orders not in this list (${x.closedIncluded ? 'filtered out' : 'closed / short-closed / cancelled orders, or filtered out'})`);
  return `Outstanding tile ${inr(x.tile)} = all pending bills (${src}); this line ${inr(x.line)} = the ${x.lineOrders} listed order(s) only. Difference ${inr(diff)}: ${parts.join('; ')}. Same source – tap the tile for every bill.`;
}
