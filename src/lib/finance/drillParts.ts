// Parts behind the money / management tiles (Puja 06-12-2026 tile rule): which rows make up a tile figure, so the list
// behind the tile adds up to it. Pure (tests in tests/drillParts.test.ts).
import { AGE_BUCKETS, type AgeBucket, type AgeingSummary } from './ageing';
import type { PurchaseHead } from './profit';

/** Financial year (Apr–Mar, start year) of a yyyy-mm(-dd) date. */
export const fyOfMonth = (m: string): number => (Number(m.slice(5, 7)) >= 4 ? Number(m.slice(0, 4)) : Number(m.slice(0, 4)) - 1);
/** "FY 2026-27". */
export const fyLabel = (fy: number) => `FY ${fy}-${String(fy + 1).slice(2)}`;

/** Outstanding tile filters: total, overdue (past due date) or one age bucket (days since the bill date). */
export type OutFilter = 'total' | 'overdue' | AgeBucket;
export const OUT_FILTERS: OutFilter[] = ['total', 'overdue', ...AGE_BUCKETS];
export const isOutFilter = (s: string | null | undefined): s is OutFilter => !!s && (OUT_FILTERS as string[]).includes(s);

/** Bills of an outstanding list that make up the tile `f` (same tests as `ageing()`). */
export function outRows<T extends { overdueDays: number; bucket: AgeBucket }>(rows: T[], f: OutFilter): T[] {
  if (f === 'total') return rows;
  if (f === 'overdue') return rows.filter((r) => r.overdueDays > 0);
  return rows.filter((r) => r.bucket === f);
}
/** The tile figure of filter `f` from the ageing summary. */
export const outFigure = (a: AgeingSummary, f: OutFilter): number => (f === 'total' ? a.total : f === 'overdue' ? a.overdue : a.buckets[f]);
export const outFilterLabel = (f: OutFilter): string => (f === 'total' ? 'all bills not yet paid' : f === 'overdue' ? 'bills past due date' : `bills ${f} days old (from bill date)`);

/** Contribution part of a Tally purchase line (same split as the MIS: RM, freight in / out; anything else is not a variable cost there). */
export function contributionHead(h: PurchaseHead): 'RM' | 'FREIGHT' | null {
  if (h === 'RM') return 'RM';
  if (h === 'FREIGHT_IN' || h === 'FREIGHT_OUT') return 'FREIGHT';
  return null;
}

/** Signed value of a contribution part: sales add, costs subtract – the parts sum to the contribution. */
export const contributionSign = (part: 'SALES' | 'RM' | 'FREIGHT' | 'JOBWORK'): 1 | -1 => (part === 'SALES' ? 1 : -1);

/** Group voucher lines into one row per voucher (key), summing the amount; first line keeps the other fields. */
export function byVoucher<T>(lines: T[], key: (l: T) => string, amount: (l: T) => number): { first: T; amount: number; lines: number }[] {
  const m = new Map<string, { first: T; amount: number; lines: number }>();
  for (const l of lines) {
    const k = key(l);
    const g = m.get(k);
    if (g) {
      g.amount += amount(l);
      g.lines += 1;
    } else m.set(k, { first: l, amount: amount(l), lines: 1 });
  }
  return [...m.values()];
}
