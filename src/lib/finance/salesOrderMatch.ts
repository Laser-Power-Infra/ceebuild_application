// Tally sales <-> app order mapping (Puja 06-12-2026). Pure – tests/salesOrderMatch.test.ts.
//
// For each Tally sales voucher not yet mapped, the rules pick the app order:
//   1 ALIAS          a Tally order ref saved earlier on an order (every confirmed link saves its ref)
//   2 ORDER_REF      the Tally order ref names the order: client PO no. (O225Y-00062, 42008150 …) or our Tally SO no.
//                    (CB-SO/…); prefixes such as "PO No.", "CB-SO/" are ignored
//   3 INVOICE_NO     the voucher no. is an app invoice no. (same no., else the number part within the date window)
//   4 DISPATCH_REF   the Tally dispatch ref is an app dispatch's invoice / LR / e-way bill no.
//   5 PARTY_QTY_DATE same party, an app invoice / dispatch within ± the date window with the same kg (qty tolerance)
// One order found by a rule = auto-link (recorded). Several, or only party + item = suggestions for the Fix screen.
// Scrap sales (item / voucher type says scrap) = "No order – scrap / misc sale".

import { normRef } from './profit';
import { billCore, normDocNo } from './docMatch';
import { sameParty } from '../stores/tallyIncoming';

export type SmRule = 'ALIAS' | 'ORDER_REF' | 'INVOICE_NO' | 'DISPATCH_REF' | 'PARTY_QTY_DATE' | 'PARTY_ITEM';
export const SM_RULE_LABEL: Record<SmRule, string> = {
  ALIAS: 'Tally order ref saved on the order earlier',
  ORDER_REF: 'Tally order ref = PO no. / Tally SO no. of the order',
  INVOICE_NO: 'Voucher no. = app invoice no.',
  DISPATCH_REF: 'Dispatch ref = app dispatch (invoice / LR / e-way bill no.)',
  PARTY_QTY_DATE: 'Same party, same kg, app invoice / dispatch within the date window',
  PARTY_ITEM: 'Same party, item named in the order',
};
/** Rules that link on their own when they find exactly one order. */
export const AUTO_RULES: SmRule[] = ['ALIAS', 'ORDER_REF', 'INVOICE_NO', 'DISPATCH_REF', 'PARTY_QTY_DATE'];

export interface SmOrder {
  id: number;
  po: string;
  /** PO no., Tally SO no., legacy spellings. */
  refs: string[];
  /** Client / docket party names. */
  parties: string[];
  /** Item names of the order lines. */
  items: string[];
  open: boolean;
}
export interface SmDoc {
  orderId: number;
  kind: 'INVOICE' | 'DISPATCH';
  /** Numbers the Tally side may quote (invoice no., LR, e-way bill …). */
  nos: (string | null)[];
  date: string | null;
  kg: number | null;
}
export interface SmVoucher {
  key: string;
  voucherNo: string | null;
  date: string;
  voucherType: string | null;
  party: string | null;
  orderRef: string | null;
  dispatchRef: string | null;
  items: string[];
  kg: number | null;
}
export interface SmCandidate {
  orderId: number;
  rule: SmRule;
  score: number;
  why: string;
}
export interface SmResult {
  kind: 'AUTO' | 'SUGGEST' | 'NO_ORDER' | 'NONE';
  orderId: number | null;
  rule: SmRule | null;
  why: string;
  candidates: SmCandidate[];
}
export interface SmSettings {
  /** ± days between the Tally voucher and the app invoice / dispatch. */
  days: number;
  /** ± % kg tolerance (recon_settings qty tolerance). */
  qtyTolPct: number;
}

const PREFIX = /\b(?:CB\s*[-/]?\s*SO|S\s*\.?\s*O|P\s*\.?\s*O|ORDER|NO|NUMBER|REF|DT|DATED|DATE)\b\s*[.:#/-]?\s*/g;
const PO_TOKEN = /[A-Z]{1,4}\d{2}Y-?\d{3,6}/g;
const LONG_NO = /\b\d{6,}\b/g;

/**
 * Keys of an order reference as written in Tally or on the order: the whole ref without prefixes, each part
 * between separators (@ , ; & | AND), PO-style tokens (O225Y-00062) and long numbers (42008150). Keys < 4 chars dropped.
 */
export function orderRefKeys(ref: string | null | undefined): string[] {
  const raw = String(ref ?? '').toUpperCase();
  if (!raw.trim()) return [];
  const out = new Set<string>();
  const add = (s: string) => {
    const k = normRef(s.replace(PREFIX, ' '));
    if (k.length >= 4) out.add(k);
  };
  add(raw);
  for (const part of raw.split(/\s*(?:[@,;&|]|\bAND\b)\s*/)) add(part);
  for (const m of raw.match(PO_TOKEN) ?? []) out.add(normRef(m));
  for (const m of raw.match(LONG_NO) ?? []) out.add(m);
  return [...out];
}

/** Reference index: key -> order ids. */
export function buildRefIndex(orders: SmOrder[], aliases: { key: string; orderId: number }[]): { refs: Map<string, Set<number>>; alias: Map<string, number> } {
  const refs = new Map<string, Set<number>>();
  for (const o of orders)
    for (const r of [o.po, ...o.refs])
      for (const k of orderRefKeys(r)) {
        const s = refs.get(k) ?? new Set<number>();
        s.add(o.id);
        refs.set(k, s);
      }
  const alias = new Map<string, number>();
  for (const a of aliases) if (a.key) alias.set(a.key, a.orderId);
  return { refs, alias };
}

const SCRAP_RE = /\b(?:SCRAP|SCRAPS|MELTING|TURNINGS?|BORINGS?|OFF\s?-?CUTS?|WASTAGE)\b/i;
/** Scrap sale: an item or the voucher type says scrap. */
export const isScrapSale = (v: Pick<SmVoucher, 'items' | 'voucherType'>) => SCRAP_RE.test(v.voucherType ?? '') || (v.items.length > 0 && v.items.every((i) => SCRAP_RE.test(i)));

const dayDiff = (a: string | null, b: string | null) => (a && b ? Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000 : Infinity);
const STOP = new Set(['MS', 'GI', 'HDG', 'THE', 'AND', 'FOR', 'WITH', 'OF', 'SUPPLY', 'ITEM', 'NOS', 'KG', 'SET', 'SETS', 'GALVANISED', 'GALVANIZED', 'FABRICATED']);
const words = (s: string) => new Set(s.toUpperCase().split(/[^A-Z0-9]+/).filter((w) => w.length >= 2 && !STOP.has(w)));
/** Share of the Tally item's words found in the order's item names (0..1). */
export function itemOverlap(tallyItems: string[], orderItems: string[]): number {
  const t = new Set(tallyItems.flatMap((i) => [...words(i)]));
  if (!t.size) return 0;
  const o = new Set(orderItems.flatMap((i) => [...words(i)]));
  let hit = 0;
  for (const w of t) if (o.has(w)) hit++;
  return hit / t.size;
}

const docNoMatch = (a: string | null | undefined, b: string | null | undefined) => {
  const x = normDocNo(a);
  const y = normDocNo(b);
  return x.length >= 3 && x === y;
};

/** The order of one Tally sales voucher by the rules (see the header). */
export function matchSalesVoucher(v: SmVoucher, orders: SmOrder[], docs: SmDoc[], idx: ReturnType<typeof buildRefIndex>, s: SmSettings): SmResult {
  const byId = new Map(orders.map((o) => [o.id, o]));
  const partyOk = (orderId: number) => !!v.party && (byId.get(orderId)?.parties ?? []).some((p) => sameParty(p, v.party));
  const one = (ids: Iterable<number>) => {
    const u = [...new Set(ids)].filter((id) => byId.has(id));
    return u;
  };
  const result = (rule: SmRule, ids: number[], why: (id: number) => string): SmResult | null => {
    if (!ids.length) return null;
    // A party that differs from the order's party never auto-links (Billing confirms).
    const good = ids.filter((id) => !v.party || partyOk(id) || rule === 'ALIAS');
    if (good.length === 1 && (ids.length === 1 || rule === 'PARTY_QTY_DATE')) return { kind: 'AUTO', orderId: good[0], rule, why: why(good[0]), candidates: [{ orderId: good[0], rule, score: 1, why: why(good[0]) }] };
    return { kind: 'SUGGEST', orderId: null, rule, why: `${SM_RULE_LABEL[rule]} – ${ids.length} orders, or the party differs`, candidates: ids.map((id) => ({ orderId: id, rule, score: partyOk(id) ? 0.9 : 0.5, why: why(id) })) };
  };

  if (isScrapSale(v)) return { kind: 'NO_ORDER', orderId: null, rule: null, why: 'Scrap sale – no order', candidates: [] };

  const keys = orderRefKeys(v.orderRef);
  // 1 alias
  const aliasIds = one(keys.map((k) => idx.alias.get(k)).filter((x): x is number => x != null));
  const r1 = result('ALIAS', aliasIds, () => `Tally order ref "${v.orderRef}" saved on this order earlier`);
  if (r1) return r1;
  // 2 order ref
  const refIds = one(keys.flatMap((k) => [...(idx.refs.get(k) ?? [])]));
  const r2 = result('ORDER_REF', refIds, (id) => `Tally order ref "${v.orderRef}" = PO ${byId.get(id)?.po}`);
  if (r2) return r2;
  // 3 invoice no.
  const invs = docs.filter((d) => d.kind === 'INVOICE');
  let invIds = one(invs.filter((d) => d.nos.some((n) => docNoMatch(n, v.voucherNo))).map((d) => d.orderId));
  if (!invIds.length && v.voucherNo) {
    const core = billCore(v.voucherNo);
    if (core.length >= 2) invIds = one(invs.filter((d) => dayDiff(d.date, v.date) <= s.days && d.nos.some((n) => billCore(n) === core)).map((d) => d.orderId));
  }
  const r3 = result('INVOICE_NO', invIds, () => `Voucher ${v.voucherNo} = app invoice`);
  if (r3) return r3;
  // 4 dispatch ref
  if (v.dispatchRef) {
    const dIds = one(docs.filter((d) => d.nos.some((n) => docNoMatch(n, v.dispatchRef))).map((d) => d.orderId));
    const r4 = result('DISPATCH_REF', dIds, () => `Dispatch ref ${v.dispatchRef} = app dispatch`);
    if (r4) return r4;
  }
  // 5 party + kg + date
  const cands: SmCandidate[] = [];
  if (v.party && v.kg && v.kg > 0) {
    const hits = docs.filter((d) => d.kg && partyOk(d.orderId) && dayDiff(d.date, v.date) <= s.days && (Math.abs(d.kg - v.kg!) / v.kg!) * 100 <= s.qtyTolPct);
    const ids = one(hits.map((d) => d.orderId));
    if (ids.length === 1) {
      const d = hits[0];
      return { kind: 'AUTO', orderId: ids[0], rule: 'PARTY_QTY_DATE', why: `Same party, ${Math.round(v.kg)} kg, app ${d.kind === 'INVOICE' ? 'invoice' : 'dispatch'} ${d.nos.find(Boolean) ?? ''} of ${d.date}`, candidates: [{ orderId: ids[0], rule: 'PARTY_QTY_DATE', score: 1, why: 'same party + kg + date' }] };
    }
    for (const id of ids) cands.push({ orderId: id, rule: 'PARTY_QTY_DATE', score: 0.8, why: `Same party, same kg within ${s.days} days` });
  }
  // 6 party + item (suggestion only)
  if (v.party) {
    for (const o of orders) {
      if (cands.some((c) => c.orderId === o.id) || !o.parties.some((p) => sameParty(p, v.party))) continue;
      const ov = itemOverlap(v.items, o.items);
      if (ov <= 0 && !o.open) continue;
      cands.push({ orderId: o.id, rule: 'PARTY_ITEM', score: Math.round((0.3 + 0.4 * ov + (o.open ? 0.1 : 0)) * 100) / 100, why: ov > 0 ? `Same party, ${Math.round(ov * 100)} % of the item words in the order` : 'Same party, open order' });
    }
  }
  cands.sort((a, b) => b.score - a.score || b.orderId - a.orderId);
  return cands.length
    ? { kind: 'SUGGEST', orderId: null, rule: cands[0].rule, why: `${cands.length} possible order(s) – Billing confirms`, candidates: cands.slice(0, 10) }
    : { kind: 'NONE', orderId: null, rule: null, why: v.party ? 'No order of this party in the app' : 'No party / order ref on the voucher', candidates: [] };
}

/**
 * Alias keys to save on `orderId` after a confirmed link: keys of the Tally order ref that do not already point to
 * this order and do not point to another order (no alias that would move another order's invoices).
 */
export function aliasKeysToSave(orderRef: string | null | undefined, orderId: number, idx: ReturnType<typeof buildRefIndex>): string[] {
  return orderRefKeys(orderRef).filter((k) => {
    const a = idx.alias.get(k);
    if (a != null) return false;
    const r = idx.refs.get(k);
    return !r || r.size === 0;
  });
}

/**
 * Reverse side: open app orders with a balance whose party has unmapped Tally sales. Pairs each order with the
 * unmapped vouchers that name it as a candidate, else of the same party, newest first.
 */
export function pendingOrderPairs(
  pending: { orderId: number; po: string; balanceKg: number; parties: string[] }[],
  unmapped: { key: string; party: string | null; kg: number | null; date: string; candidates: number[] }[],
): { orderId: number; po: string; balanceKg: number; vouchers: { key: string; kg: number | null; date: string; named: boolean }[]; tallyKg: number }[] {
  const out = [];
  for (const o of pending) {
    if (!(o.balanceKg > 0)) continue;
    const vs = unmapped
      .filter((u) => u.candidates.includes(o.orderId) || (u.party && o.parties.some((p) => sameParty(p, u.party))))
      .map((u) => ({ key: u.key, kg: u.kg, date: u.date, named: u.candidates.includes(o.orderId) }))
      .sort((a, b) => Number(b.named) - Number(a.named) || b.date.localeCompare(a.date));
    if (!vs.length) continue;
    out.push({ orderId: o.orderId, po: o.po, balanceKg: o.balanceKg, vouchers: vs.slice(0, 20), tallyKg: vs.reduce((t, v) => t + (v.kg ?? 0), 0) });
  }
  return out.sort((a, b) => b.tallyKg - a.tallyKg);
}
