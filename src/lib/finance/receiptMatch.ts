// Tally receipts (T09) -> app orders (Puja 06-12-2026: "925 receipts in Tally vs 0 in the app"). Pure
// (tests/receiptMatch.test.ts). Rules in order, first that decides wins:
//  1. Invoice ref: the bill-wise ref (Agst Ref) or an invoice no. written in the narration = a sales invoice of the same
//     party (Tally T01 voucher or app invoice; same no. as written, else the same number part) -> that invoice's order
//     (sales map tl_order_links / the app invoice's order).
//  2. Order ref on the receipt -> the order with that PO no. / Tally SO no. / saved alias.
//  3. Advance / on account (bill type or narration) with no order from 1–2 -> marked ON_ACCOUNT (not a Fix item).
//  4. Party + amount: exactly one open invoice of the party (linked to one order, dated within the window before the
//     receipt, not already paid by an earlier receipt) whose total = the receipt (with or without TDS) ± tolerance.
//  5. Party without any sales / order = OTHER (not a customer receipt); else NONE (Fix list).
// One order = LINK (auto, recorded); more than one = UNCLEAR (Fix with candidates).

import { normDocNo, sameBill } from './docMatch';

export type RcptRule = 'BILL_REF' | 'ORDER_REF' | 'ADVANCE_REF' | 'PARTY_AMOUNT';
export const RCPT_RULE_LABEL: Record<RcptRule, string> = {
  BILL_REF: 'Invoice ref on the receipt',
  ORDER_REF: 'Order ref on the receipt',
  ADVANCE_REF: 'Advance against the order ref',
  PARTY_AMOUNT: 'Party + amount = one open invoice',
};
export const RCPT_AUTO_LABEL = (r: RcptRule) => `Auto – ${RCPT_RULE_LABEL[r]}`;

export interface RcptReceipt {
  id: string;
  party: string | null;
  /** yyyy-mm-dd */
  date: string;
  billRef: string | null;
  orderRef: string | null;
  amount: number;
  tds: number;
  /** Tally bill type: Agst Ref / New Ref / Advance / On Account. */
  mode: string | null;
  narration: string | null;
}

export interface RcptInvoice {
  /** "T:<guid>" (Tally voucher) or "A:<id>" (app invoice). */
  key: string;
  no: string;
  date: string;
  party: string | null;
  total: number;
  orderIds: number[];
  appInvoiceId: number | null;
}

export interface RcptCandidate {
  orderId: number;
  rule: RcptRule;
  invoiceKey: string | null;
  appInvoiceId: number | null;
  why: string;
  score: number;
}

export interface RcptMatch {
  state: 'LINK' | 'UNCLEAR' | 'ON_ACCOUNT' | 'NONE' | 'OTHER';
  rule: RcptRule | null;
  orderId: number | null;
  invoiceKey: string | null;
  appInvoiceId: number | null;
  advance: boolean;
  candidates: RcptCandidate[];
  why: string;
}

export interface RcptCtx {
  partyOk(a: string | null, b: string | null): boolean;
  ordersOfRef(ref: string): number[];
  /** The party has Tally sales or an app order. */
  isSalesParty(party: string | null): boolean;
  amountTolRs: number;
  windowDays: number;
  /** Invoice keys already paid by an earlier receipt (party + amount rule skips them). */
  used: Set<string>;
}

const ADV_RE = /\badvance\b|\bon\s*-?\s*account\b|\bnew\s*ref\b/i;
/** Advance / on-account receipt (bill type, else the narration). */
export const isAdvance = (mode: string | null | undefined, narration: string | null | undefined) =>
  ADV_RE.test(String(mode ?? '')) || /\badvance\b|\bon\s*-?\s*account\b/i.test(String(narration ?? ''));

/** Invoice nos. of a receipt: the bill-wise ref(s), then nos. written after "inv / invoice / bill" in the narration. */
export function invoiceRefsIn(billRef: string | null | undefined, narration: string | null | undefined): string[] {
  const out: string[] = [];
  const add = (s: string) => {
    const t = s.trim().replace(/[.,;:]+$/, '');
    if (normDocNo(t).length >= 2 && /\d/.test(t) && !out.some((x) => normDocNo(x) === normDocNo(t))) out.push(t);
  };
  for (const p of String(billRef ?? '').split(/[,;&]+/)) if (!ADV_RE.test(p)) add(p);
  const re = /\b(?:inv(?:oice)?|bill)\s*(?:no\.?|nos\.?|#)?\s*[:.\-]?\s*([A-Z0-9][A-Z0-9/\-]{0,30})/gi;
  for (const m of String(narration ?? '').matchAll(re)) add(m[1]);
  return out;
}

const near = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol;
const fmt = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;
const dmy = (s: string) => s.split('-').reverse().join('-');

function decide(cands: RcptCandidate[], advance: boolean, why: string): RcptMatch {
  const orders = [...new Set(cands.map((c) => c.orderId))];
  const best = cands[0];
  if (orders.length === 1) return { state: 'LINK', rule: best.rule, orderId: best.orderId, invoiceKey: best.invoiceKey, appInvoiceId: cands.find((c) => c.appInvoiceId)?.appInvoiceId ?? null, advance, candidates: cands, why: best.why };
  return { state: 'UNCLEAR', rule: null, orderId: null, invoiceKey: null, appInvoiceId: null, advance, candidates: cands, why };
}

export function matchReceipt(r: RcptReceipt, invoices: RcptInvoice[], ctx: RcptCtx): RcptMatch {
  const advance = isAdvance(r.mode, r.narration);
  const none = (state: RcptMatch['state'], why: string): RcptMatch => ({ state, rule: null, orderId: null, invoiceKey: null, appInvoiceId: null, advance, candidates: [], why });
  const mine = invoices.filter((i) => ctx.partyOk(i.party, r.party));
  let unlinkedInvoice: string | null = null;

  // 1. Invoice ref.
  const refs = invoiceRefsIn(r.billRef, r.narration);
  const byRef: RcptCandidate[] = [];
  for (const ref of refs) {
    for (const inv of mine.filter((i) => sameBill(i.no, ref, true))) {
      if (!inv.orderIds.length) unlinkedInvoice ??= inv.no;
      for (const o of inv.orderIds) if (!byRef.some((c) => c.orderId === o && c.invoiceKey === inv.key)) byRef.push({ orderId: o, rule: 'BILL_REF', invoiceKey: inv.key, appInvoiceId: inv.appInvoiceId, why: `Invoice ${inv.no} of ${dmy(inv.date)} (${fmt(inv.total)})`, score: normDocNo(inv.no) === normDocNo(ref) ? 1 : 0.9 });
    }
  }
  if (byRef.length) return decide(byRef.sort((a, b) => b.score - a.score), advance, `Invoice ref(s) ${refs.join(', ')} name invoices of ${[...new Set(byRef.map((c) => c.orderId))].length} orders`);

  // 2. Order ref.
  if (r.orderRef && r.orderRef.trim()) {
    const ids = ctx.ordersOfRef(r.orderRef);
    if (ids.length) {
      const rule: RcptRule = advance ? 'ADVANCE_REF' : 'ORDER_REF';
      return decide(ids.map((o) => ({ orderId: o, rule, invoiceKey: null, appInvoiceId: null, why: `Order ref "${r.orderRef}"`, score: 0.95 })), advance, `Order ref "${r.orderRef}" names ${ids.length} orders`);
    }
  }

  // 3. Advance / on account.
  if (advance) return none('ON_ACCOUNT', `Advance / on account${r.mode ? ` (${r.mode})` : ''} – no order named`);

  // 4. Party + amount = one open invoice.
  const lo = Date.parse(r.date) - ctx.windowDays * 86_400_000;
  const byAmt = mine.filter((i) => i.orderIds.length === 1 && !ctx.used.has(i.key) && i.date <= r.date && Date.parse(i.date) >= lo && (near(i.total, r.amount, ctx.amountTolRs) || (r.tds > 0 && near(i.total, r.amount + r.tds, ctx.amountTolRs))));
  if (byAmt.length) {
    const c = byAmt
      .sort((a, b) => b.date.localeCompare(a.date))
      .map((i) => ({ orderId: i.orderIds[0], rule: 'PARTY_AMOUNT' as const, invoiceKey: i.key, appInvoiceId: i.appInvoiceId, why: `Invoice ${i.no} of ${dmy(i.date)} = ${fmt(i.total)}`, score: 0.8 }));
    // Two open invoices of the same amount: unclear even for one order (which invoice it pays is not known).
    if (byAmt.length === 1) return decide(c, advance, c[0].why);
    return { state: 'UNCLEAR', rule: null, orderId: null, invoiceKey: null, appInvoiceId: null, advance, candidates: c, why: `${byAmt.length} open invoices of ${fmt(r.amount)} for this party` };
  }

  // 5. Nothing.
  if (!ctx.isSalesParty(r.party)) return none('OTHER', 'Party has no sales / order – not a customer receipt');
  if (unlinkedInvoice) return none('NONE', `Invoice ${unlinkedInvoice} is in Tally but not linked to an order – map it on the sales map first`);
  return none('NONE', refs.length ? `Invoice ref(s) ${refs.join(', ')} not found for this party` : `No invoice ref, order ref or open invoice of ${fmt(r.amount)}`);
}

/** Matches receipts in date order so an invoice paid by an earlier receipt is not offered again (party + amount). */
export function matchReceipts(rs: RcptReceipt[], invoices: RcptInvoice[], ctx: Omit<RcptCtx, 'used'>, fixed: Map<string, number | null> = new Map()): Map<string, RcptMatch> {
  const used = new Set<string>();
  const out = new Map<string, RcptMatch>();
  for (const r of [...rs].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))) {
    const m = matchReceipt(r, invoices, { ...ctx, used });
    out.set(r.id, m);
    // An invoice counts as paid when this receipt links (or is already linked) to that invoice's order.
    const linkedTo = fixed.has(r.id) ? fixed.get(r.id) : m.state === 'LINK' ? m.orderId : null;
    if (linkedTo != null) for (const c of m.candidates) if (c.invoiceKey && c.orderId === linkedTo) used.add(c.invoiceKey);
  }
  return out;
}

/** An app invoice that is also in Tally (same no. as written): the Tally voucher is used, the app id kept on it. */
export const sameInvoiceNo = (a: string | null | undefined, b: string | null | undefined) => !!normDocNo(a) && normDocNo(a) === normDocNo(b);
