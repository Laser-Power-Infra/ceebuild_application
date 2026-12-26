// Stock origin – "ye section kiske against tha" (rule 299, Puja 21-12-2026: "abhi purchase entries ki mapping hone se
// confirm hojaega kiska piece h, to har stock / offcut k against mark krna"). Every store bar / offcut and every cut piece
// carries the order it was bought or cut for. Rules in order, first that decides wins:
//   1. own record: cut piece from_order_id; bar reserved to "IND-<order>-…"; offcut "Remnant of job <no>" / "Offcut of
//      Card … / WO-<n> …" (the job / card order); "Assigned from stock row #<n>" follows that row (at most 3 steps);
//   2. a cut piece whose mark is on exactly one live order's BOM with the same section + length;
//   3. purchase: the RM receipts (indent → order) and the Tally purchase lines mapped to an order (tl_order_links, size
//      from the item name or tally_voucher_size) of the same section, on or before the day the row came into stock:
//      only one order ever bought it = "From purchase"; else the latest one = "Assumed – last purchase" (others counted);
//   4. nothing = "Not traced" with the reason. An Admin's own choice (MANUAL) is never overwritten.

export type OriginBasis = 'RECORD' | 'BOM_MARK' | 'PURCHASE' | 'PURCHASE_ASSUMED' | 'NOT_TRACED' | 'MANUAL';

export interface OriginResult {
  orderId: number | null;
  basis: OriginBasis;
  /** Plain words shown on the Stock page. */
  how: string;
}

/** What the row's own note says about where it came from. */
export function noteRefs(note: string | null | undefined): { jobNo?: string; orderId?: number; parentRow?: number; indentOrder?: number } {
  const s = String(note ?? '');
  const out: { jobNo?: string; orderId?: number; parentRow?: number } = {};
  const job = /Remnant of job\s+([A-Z0-9/\-]+)/i.exec(s);
  if (job) out.jobNo = job[1];
  const wo = /\bWO-(\d+)\b/i.exec(s);
  if (wo) out.orderId = Number(wo[1]);
  const parent = /from stock row #(\d+)|\(store #(\d+)\)/i.exec(s);
  if (parent) out.parentRow = Number(parent[1] ?? parent[2]);
  return out;
}

/** Order of a reserved indent no. ("IND-12-STOCK", "IND-12-3"); null when not ours. */
export function indentOrder(reservedIndentNo: string | null | undefined): number | null {
  const m = /^IND-(\d+)-/i.exec(String(reservedIndentNo ?? '').trim());
  return m ? Number(m[1]) : null;
}

export interface PurchaseCandidate {
  orderId: number;
  date: string; // yyyy-mm-dd
  ref: string; // "RM receipt R-3" / "Tally purchase 123"
}

/**
 * Rule 3: purchases of the section on or before the day the row came into stock. One order only = From purchase; else
 * the latest = Assumed, with how many other orders bought the same section.
 */
export function pickPurchase(cands: PurchaseCandidate[], inStockDay: string, woOf: (id: number) => string): OriginResult | null {
  const before = cands.filter((c) => c.date <= inStockDay);
  const pool = before.length ? before : [];
  if (!pool.length) return null;
  const orders = [...new Set(pool.map((c) => c.orderId))];
  const latest = pool.slice().sort((a, b) => b.date.localeCompare(a.date) || b.orderId - a.orderId)[0];
  const d = latest.date.split('-').reverse().join('-');
  if (orders.length === 1) return { orderId: latest.orderId, basis: 'PURCHASE', how: `From purchase – only ${woOf(latest.orderId)} bought this section (${latest.ref}, ${d})` };
  return { orderId: latest.orderId, basis: 'PURCHASE_ASSUMED', how: `Assumed – last purchase of this section before it came into stock: ${woOf(latest.orderId)} (${latest.ref}, ${d}); ${orders.length - 1} other order(s) also bought it` };
}

/**
 * Rule 3b (Puja 25-12-2026 "indent se bhi nahi pata chal raha?"): no purchase of the section is mapped – the indents that
 * asked for the section on or before the day it came into stock. One order = From indent, else the latest = Assumed.
 */
export function pickIndent(cands: PurchaseCandidate[], inStockDay: string, woOf: (id: number) => string): OriginResult | null {
  const pool = cands.filter((c) => c.date <= inStockDay);
  if (!pool.length) return null;
  const orders = [...new Set(pool.map((c) => c.orderId))];
  const latest = pool.slice().sort((a, b) => b.date.localeCompare(a.date) || b.orderId - a.orderId)[0];
  const d = latest.date.split('-').reverse().join('-');
  if (orders.length === 1) return { orderId: latest.orderId, basis: 'PURCHASE', how: `From indent – only ${woOf(latest.orderId)} indented this section (${latest.ref}, ${d}); no purchase mapped` };
  return { orderId: latest.orderId, basis: 'PURCHASE_ASSUMED', how: `Assumed – last indent of this section before it came into stock: ${woOf(latest.orderId)} (${latest.ref}, ${d}); ${orders.length - 1} other order(s) also indented it; no purchase mapped` };
}

/** Rule 2: the mark on exactly one live order's BOM with the same section + length. */
export function pickBomMark(markNo: string | null | undefined, hits: { orderId: number }[], woOf: (id: number) => string): OriginResult | null {
  const orders = [...new Set(hits.map((h) => h.orderId))];
  if (!markNo || orders.length !== 1) return null;
  return { orderId: orders[0], basis: 'BOM_MARK', how: `Mark ${markNo} is on the BOM of ${woOf(orders[0])} only (same section + length)` };
}
