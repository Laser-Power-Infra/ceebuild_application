/**
 * Collections per month from Tally receipts (Puja 06-12-2026, fix list 11: Home "Collected (Dec)" showed ₹0 and last
 * month ₹0 – it read only receipts already matched to an app order). Collected = every Tally T09 receipt line dated in
 * the month, customer receipts only: a receipt marked OTHER on the receipts map (party with no sales / order – not a
 * customer) is left out. Matching to an order is not needed. Pure and client-safe.
 */

export interface ReceiptLine {
  /** yyyy-mm-dd */
  date: string;
  amount: number;
  /** Receipts-map state (tl_receipt_links.state); 'OTHER' = not a customer receipt. */
  state?: string | null;
}

/** A receipt that counts as a customer collection. */
export const isCustomerReceipt = (r: Pick<ReceiptLine, 'state'>) => String(r.state ?? '').toUpperCase() !== 'OTHER';

/** yyyy-mm of the month before `ym` (yyyy-mm). */
export function prevMonth(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
}

/** Customer collections per month (yyyy-mm -> ₹), rounded to paise. */
export function collectionsByMonth(rows: ReceiptLine[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of rows) {
    if (!isCustomerReceipt(r) || !r.date) continue;
    const k = r.date.slice(0, 7);
    out.set(k, Math.round(((out.get(k) ?? 0) + (Number(r.amount) || 0)) * 100) / 100);
  }
  return out;
}

/** The last `n` months up to `ym` (oldest first) with their totals (0 when nothing collected). */
export function lastMonths(byMonth: Map<string, number>, ym: string, n: number): { month: string; collected: number }[] {
  const ms: string[] = [];
  let m = ym;
  for (let i = 0; i < n; i++) {
    ms.unshift(m);
    m = prevMonth(m);
  }
  return ms.map((month) => ({ month, collected: byMonth.get(month) ?? 0 }));
}
