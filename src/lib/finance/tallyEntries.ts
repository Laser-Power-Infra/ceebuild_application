/**
 * Accounts = Tally entries + their gap from execution only (Puja 06-12-2026: "accounts m only phle tally entries dif
 * types jo bhi h aur unka gap from execution sirf utna hi chahie"). Each Tally report (tl_* table) maps to the
 * execution check it is compared with: a flow stage of the Tally ↔ app check (flowGaps), the steel stock check, or the
 * purchase / job-work reconciliation; book-only reports (outstanding, masters) have no execution counterpart. Pure.
 */
import type { FlowKey } from '@/modules/finance/server/flowGaps';

export type GapSource = { kind: 'FLOW'; flow: FlowKey; vs: string } | { kind: 'STOCK'; vs: string } | { kind: 'RECON'; vs: string } | { kind: 'NONE'; why: string };

export const GAP_OF_TABLE: Record<string, GapSource> = {
  tl_so_lines: { kind: 'FLOW', flow: 'so', vs: 'Orders in the app' },
  tl_po_lines: { kind: 'FLOW', flow: 'po', vs: 'Indent POs / annexures (steel)' },
  tl_grn: { kind: 'FLOW', flow: 'grn', vs: 'RM receipts (steel)' },
  tl_jobwork_movement: { kind: 'FLOW', flow: 'jwout', vs: 'Galvanising / outside job-work challans out' },
  tl_jobwork: { kind: 'FLOW', flow: 'jwbill', vs: 'Galvanising / outside job-work challans' },
  tl_delivery_note: { kind: 'FLOW', flow: 'dn', vs: 'Dispatches' },
  tl_eway: { kind: 'FLOW', flow: 'eway', vs: 'Dispatch e-way bills' },
  tl_sales: { kind: 'FLOW', flow: 'inv', vs: 'Invoices / dispatches' },
  tl_receipts: { kind: 'FLOW', flow: 'rcpt', vs: 'Collections' },
  tl_stock: { kind: 'STOCK', vs: 'Store steel stock by section' },
  tl_purchase: { kind: 'RECON', vs: 'Indent / PO lines (purchase), job-work challans, rate contracts' },
  tl_payments: { kind: 'NONE', why: 'Compared with the bank statement (section 2), cash buys and party statements (section 3)' },
};

export function gapOf(table: string): GapSource {
  return GAP_OF_TABLE[table] ?? { kind: 'NONE', why: 'Book figure – no execution entry to compare with' };
}

export interface GapCount {
  tallyOnly: number;
  appOnly: number;
  differ: number;
  waiting: number;
  note: string | null;
}

/** Tile tone: red = a gap either way, amber = only kg differences / waiting, green = clean, grey = nothing compared. */
export function gapTone(g: GapCount | null): 'red' | 'amber' | 'green' | 'grey' {
  if (!g) return 'grey';
  if (g.tallyOnly + g.appOnly > 0) return 'red';
  if (g.differ > 0) return 'amber';
  return g.note ? 'grey' : 'green';
}

/** Summary columns of a tl_* table from its column list (first match wins; null = the table has none). */
export const AMOUNT_COLS = ['amount', 'voucher_total', 'pending_amount', 'closing_value', 'value'];
export const KG_COLS = ['weight_kg', 'qty_kg', 'closing_weight_kg'];
export function pickCol(cols: string[], wanted: string[]): string | null {
  const have = new Set(cols.map((c) => c.toLowerCase()));
  return wanted.find((w) => have.has(w)) ?? null;
}

export interface TallySummary {
  table: string;
  /** VOUCHER: this month / last month; SNAPSHOT: latest as-on date; MASTER: count only. */
  kind: string;
  asOn: string | null;
  thisMonth: { n: number; rs: number | null; kg: number | null } | null;
  lastMonth: { n: number; rs: number | null; kg: number | null } | null;
  total: { n: number; rs: number | null; kg: number | null };
  topParties: { party: string; rs: number | null; n: number }[];
}
