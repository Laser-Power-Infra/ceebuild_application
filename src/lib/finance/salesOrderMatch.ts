// Tally sales <-> app order mapping (Puja 06-12-2026). Pure – tests/salesOrderMatch.test.ts.
//
// For each Tally sales voucher not yet mapped, the rules pick the app order:
//   1 ALIAS          a Tally order ref saved earlier on an order (every confirmed link saves its ref)
//   2 ORDER_REF      the Tally order ref names the order: client PO no. (O225Y-00062, 42008150 …) or our Tally SO no.
//                    (CB-SO/…); prefixes such as "PO No.", "CB-SO/" are ignored
//   3 INVOICE_NO     the voucher no. is an app invoice no. (same no., else the number part within the date window)
//   4 DISPATCH_REF   the Tally dispatch ref is an app dispatch's invoice / LR / e-way bill no.
//   5 PARTY_QTY_DATE same party, an app invoice / dispatch within ± the date window with the same kg (qty tolerance)
// One order found by a rule = auto-link (recorded). Several = suggestions for the Fix screen.
// Scrap sales (item / voucher type says scrap) = "No order – scrap / misc sale".
//
// Matching rule (Puja 06-12-2026):
//  - A voucher WITH an order ref links only to the app order with that PO no. (or that ref saved on the order). No
//    such order = "Create order from Tally"; never a "best candidate" from party name, item words, kg or another suffix.
//  - Party + kg matching only for vouchers with NO order ref ("–"), and only within the same state (GSTIN state of
//    the Tally party = order state).
//  - A ref saved on the wrong order (another party / another state / the PO no. names another order) is not followed:
//    it is flagged for Admin (aliasFlags) until an Admin confirms it.
//  - Fix list 7 (Puja 06-12-2026): every voucher still gets the same-party, same-state orders (PO not after the
//    invoice) as scored Fix candidates (PARTY_ITEM) – never auto-linked, never "Link best", never an AI auto-link.

import { normRef } from './profit';
import { billCore, normDocNo } from './docMatch';
import { sameParty } from '../stores/tallyIncoming';
import { clientRefOf, hasOwnSoRef, isOwnSoOnly } from './tallyHistory';

export type SmRule = 'ALIAS' | 'ORDER_REF' | 'INVOICE_NO' | 'DISPATCH_REF' | 'PARTY_QTY_DATE' | 'REF_SIBLING' | 'PARTY_ITEM';
export const SM_RULE_LABEL: Record<SmRule, string> = {
  ALIAS: 'Tally order ref saved on the order earlier',
  ORDER_REF: 'Tally order ref = PO no. / Tally SO no. of the order',
  INVOICE_NO: 'Voucher no. = app invoice no.',
  DISPATCH_REF: 'Dispatch ref = app dispatch (invoice / LR / e-way bill no.)',
  PARTY_QTY_DATE: 'Same party, same kg, app invoice / dispatch within the date window',
  REF_SIBLING: 'Same PO base, another suffix (Tally names a different -00n) – check',
  PARTY_ITEM: 'Same party, same state – PO not after the invoice (check)',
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
  /** PO date (YYYY-MM-DD): a PO dated after the invoice is never a candidate (Puja 06-12-2026). */
  poDate?: string | null;
  /** Delivery state of the order (PO / delivery address). */
  state?: string | null;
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
  /** State of the Tally party (from its GSTIN). */
  state?: string | null;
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
  /** No order has the Tally ref exactly: offer "Create order <ref>" (e.g. OZ26826-001 when only -003 exists). */
  createRef?: string | null;
  /** The Tally order ref is only our own SO no. (CB-SO/…): never an order of that name; link to the client PO. */
  ownSo?: boolean;
  /** Refs saved on the wrong order – not followed, flagged for Admin. */
  aliasFlags?: AliasFlag[];
}
export interface AliasFlag {
  key: string;
  orderId: number;
  why: string;
}

/** Tally order ref is really a ref (not blank / "–" / NA). */
export function hasOrderRef(ref: string | null | undefined): boolean {
  const s = String(ref ?? '').trim();
  return !!s && !/^(?:[-–—.\s]+|N\.?\s?A\.?|NIL|NONE|NO)$/i.test(s) && orderRefKeys(s).length > 0;
}

const stateKey = (s: string | null | undefined) => String(s ?? '').toUpperCase().replace(/[^A-Z]/g, '').replace(/^ORISSA$/, 'ODISHA');
/** Both states known and the same. */
export const sameState = (a: string | null | undefined, b: string | null | undefined) => !!stateKey(a) && stateKey(a) === stateKey(b);

/**
 * Why a ref saved on an order is wrong for this voucher (null = fine): the PO no. of the ref names another order,
 * the order's party differs from the Tally party, or both states are known and differ.
 */
export function aliasProblem(v: Pick<SmVoucher, 'party' | 'state' | 'orderRef'>, o: SmOrder, poIds: number[]): string | null {
  if (poIds.length && !poIds.includes(o.id)) return `ref "${v.orderRef}" is the PO no. of another order`;
  if (v.party && o.parties.length && !o.parties.some((p) => sameParty(p, v.party))) return `saved on PO ${o.po} of another party (${o.parties[0]})`;
  if (v.state && o.state && stateKey(v.state) && stateKey(o.state) && !sameState(v.state, o.state)) return `saved on PO ${o.po} of ${o.state}; Tally party is in ${v.state}`;
  return null;
}
/** Most same-party candidates listed per voucher (the Fix dropdown still lists every same-party order). */
export const PARTY_CAND_MAX = 15;

/**
 * Same-party, same-state orders as Fix candidates (Puja 06-12-2026, fix list 7): never auto-linked, only offered.
 * Excluded: a PO dated after the invoice, an order of another state (both states known), another party, and the
 * orders in `skip`. Score 0.3 + 0.3 × item-word overlap + 0.1 open order − 0.1 state not known, capped at `cap`
 * (vouchers with a Tally ref: 0.45, so "Link best" never takes one; without a ref: 0.75).
 */
export function partyStateCandidates(v: SmVoucher, orders: SmOrder[], skip: Set<number>, cap: number, max = PARTY_CAND_MAX): SmCandidate[] {
  if (!v.party) return [];
  const out: (SmCandidate & { poDate: string })[] = [];
  for (const o of orders) {
    if (skip.has(o.id) || !o.parties.some((p) => sameParty(p, v.party))) continue;
    if (!poNotAfter(o.poDate, v.date)) continue;
    const known = !!stateKey(v.state) && !!stateKey(o.state);
    if (known && !sameState(v.state, o.state)) continue;
    const ov = itemOverlap(v.items, o.items);
    const score = Math.min(cap, Math.round((0.3 + 0.3 * ov + (o.open ? 0.1 : 0) - (known ? 0 : 0.1)) * 100) / 100);
    const why = `Same party${known ? ', same state' : ' (state not known)'}${o.poDate ? `, PO of ${o.poDate}` : ''}${ov ? `, items ${Math.round(ov * 100)} % alike` : ''}${o.open ? '' : ', closed order'} – check`;
    out.push({ orderId: o.id, rule: 'PARTY_ITEM', score, why, poDate: o.poDate ?? '' });
  }
  // Best score first, then the PO closest before the invoice.
  out.sort((a, b) => b.score - a.score || b.poDate.localeCompare(a.poDate) || b.orderId - a.orderId);
  return out.slice(0, max).map((c) => ({ orderId: c.orderId, rule: c.rule, score: c.score, why: c.why }));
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
/** A PO dated after the invoice cannot be its order (unknown dates pass). */
export const poNotAfter = (poDate: string | null | undefined, voucherDate: string | null | undefined) => !poDate || !voucherDate || poDate <= voucherDate;

export function matchSalesVoucher(v: SmVoucher, orders: SmOrder[], docs: SmDoc[], idx: ReturnType<typeof buildRefIndex>, s: SmSettings, confirmedAlias: Set<string> = new Set()): SmResult {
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

  if (hasOrderRef(v.orderRef)) {
    const keys = orderRefKeys(v.orderRef);
    // Exact whole ref first (OZ26826-001 before an order that only shares a part of the ref).
    const whole = normRef(String(v.orderRef ?? '').toUpperCase().replace(PREFIX, ' '));
    const exactIds = whole.length >= 4 ? one([...(idx.refs.get(whole) ?? [])]) : [];
    const refIds = exactIds.length ? exactIds : one(keys.flatMap((k) => [...(idx.refs.get(k) ?? [])]));
    // 1 ref saved on an order – only when it is not on the wrong order (else flagged for Admin, not followed).
    const aliasFlags: AliasFlag[] = [];
    const aliasIds: number[] = [];
    for (const k of keys) {
      const id = idx.alias.get(k);
      if (id == null || !byId.has(id) || aliasIds.includes(id)) continue;
      const bad = confirmedAlias.has(k) ? null : aliasProblem(v, byId.get(id)!, refIds);
      if (bad) aliasFlags.push({ key: k, orderId: id, why: bad });
      else aliasIds.push(id);
    }
    const flags = aliasFlags.length ? { aliasFlags } : {};
    const r1 = result('ALIAS', aliasIds, () => `Tally order ref "${v.orderRef}" saved on this order earlier`);
    if (r1) return { ...r1, ...flags };
    // 2 the PO no. / Tally SO no. of the order
    const r2 = result('ORDER_REF', refIds, (id) => `Tally order ref "${v.orderRef}" = PO ${byId.get(id)?.po}`);
    if (r2) return { ...r2, ...flags };
    // Our own Tally SO no. only ("CB-SO/34/2025-26", fix list 4): never an order named after it – the voucher is
    // treated as one without a client ref (rules 3-5 below), else Fix.
    if (isOwnSoOnly(v.orderRef)) return withOwnSo(matchNoRef(v, docs, byId, partyOk, one, result, s), v.orderRef, flags);
    // No order with this ref: create it from Tally – never a guess by party / items / kg / another suffix.
    // A ref with our SO no. and the client's PO ("PF25Y-00267 / CB-SO/5/2025-26"): the order is the client's PO.
    const client = hasOwnSoRef(v.orderRef) ? clientRefOf(v.orderRef) : String(v.orderRef).trim();
    const vp = refParts(client);
    // Same-party, same-state orders are still offered on Fix (Puja 06-12-2026, fix list 7) – never linked on their own.
    const pc = partyStateCandidates(v, orders, new Set(aliasFlags.map((f) => f.orderId)), 0.45);
    return {
      kind: pc.length ? 'SUGGEST' : 'NONE',
      orderId: null,
      rule: pc.length ? 'PARTY_ITEM' : null,
      why: `No app order with PO no. "${client ?? v.orderRef}" – create it from Tally${pc.length ? `, or pick one of ${pc.length} same-party order(s)` : ''}`,
      candidates: pc,
      createRef: vp?.ref ?? (client || null),
      ...flags,
    };
  }
  return matchNoRef(v, docs, byId, partyOk, one, result, s);
}

/** A voucher whose only ref is our own Tally SO no.: the rules' result, marked (no "Create order <SO no.>"). */
function withOwnSo(r: SmResult, ref: string | null, flags: { aliasFlags?: AliasFlag[] }): SmResult {
  const why = `"${ref}" is Ceebuild's own Tally SO no., not the client PO – link to the client PO`;
  return { ...r, ...flags, ownSo: true, createRef: null, why: r.kind === 'NONE' ? `${why} on Fix (no other ref, no saved ref)` : `${r.why} (${why})` };
}

/** Rules 3-5 for a voucher without a client order ref. */
function matchNoRef(
  v: SmVoucher,
  docs: SmDoc[],
  byId: Map<number, SmOrder>,
  partyOk: (orderId: number) => boolean,
  one: (ids: Iterable<number>) => number[],
  result: (rule: SmRule, ids: number[], why: (id: number) => string) => SmResult | null,
  s: SmSettings,
): SmResult {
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
  // 5 party + kg + date – only for vouchers without an order ref, and only orders of the same state.
  const cands: SmCandidate[] = [];
  const createRef = null;
  if (v.party && v.kg && v.kg > 0) {
    const stateOk = (orderId: number) => sameState(v.state, byId.get(orderId)?.state);
    const notLater = (orderId: number) => poNotAfter(byId.get(orderId)?.poDate, v.date);
    const hits = docs.filter((d) => d.kg && partyOk(d.orderId) && stateOk(d.orderId) && notLater(d.orderId) && dayDiff(d.date, v.date) <= s.days && (Math.abs(d.kg - v.kg!) / v.kg!) * 100 <= s.qtyTolPct);
    const ids = one(hits.map((d) => d.orderId));
    if (ids.length === 1) {
      const d = hits[0];
      return { kind: 'AUTO', orderId: ids[0], rule: 'PARTY_QTY_DATE', why: `Same party, ${Math.round(v.kg)} kg, app ${d.kind === 'INVOICE' ? 'invoice' : 'dispatch'} ${d.nos.find(Boolean) ?? ''} of ${d.date}`, candidates: [{ orderId: ids[0], rule: 'PARTY_QTY_DATE', score: 1, why: 'same party + kg + date' }] };
    }
    for (const id of ids) if (!cands.some((c) => c.orderId === id)) cands.push({ orderId: id, rule: 'PARTY_QTY_DATE', score: 0.8, why: `Same party, same state, same kg within ${s.days} days` });
  }
  // Same-party, same-state orders are offered (scored), never auto-linked (Puja 06-12-2026, fix list 7).
  const kgIds = new Set(cands.map((c) => c.orderId));
  cands.sort((a, b) => b.score - a.score || b.orderId - a.orderId);
  cands.push(...partyStateCandidates(v, [...byId.values()], kgIds, 0.75));
  return cands.length
    ? { kind: 'SUGGEST', orderId: null, rule: cands[0].rule, why: kgIds.size ? `${cands.length} possible order(s) – Billing confirms` : `No order with this kg – ${cands.length} same-party, same-state order(s) to check`, candidates: cands, createRef }
    : { kind: 'NONE', orderId: null, rule: null, why: v.party ? (v.state ? 'No order ref in Tally and no same-party, same-state order with this kg – fix by hand' : 'No order ref in Tally and the party state is unknown (no GSTIN) – fix by hand') : 'No party / order ref on the voucher', candidates: [], createRef };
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

/** "OZ26826-001" -> base OZ26826, suffix 001 (the last 1–3 digits after - / or space); null when the ref has no suffix. */
export function refParts(ref: string | null | undefined): { ref: string; base: string; suffix: string } | null {
  const raw = String(ref ?? '').toUpperCase().replace(PREFIX, ' ').trim();
  const m = raw.match(/([A-Z0-9]*[A-Z][A-Z0-9]*\d|\d{5,})\s*[-/ ]\s*(\d{1,3})$/);
  if (!m) return null;
  return { ref: `${m[1]}-${m[2]}`, base: normRef(m[1]), suffix: m[2].padStart(3, '0') };
}

/** One-tap "Link best": only one candidate, or the top is a strong rule (score ≥ 0.8) at least 0.2 above the next;
 * never a same-party-only candidate (PARTY_ITEM) or another suffix (REF_SIBLING). */
export function clearBest(c: SmCandidate[]): SmCandidate | null {
  // Same-party-only candidates are listed for Fix, never one-tap, and do not compete with the rules' candidates.
  const ruled = c.filter((x) => x.rule !== 'PARTY_ITEM');
  if (!ruled.length) return null;
  const [a, b] = [...ruled].sort((x, y) => y.score - x.score);
  // Another suffix is a check candidate: Billing picks it on Fix.
  if (a.rule === 'REF_SIBLING') return null;
  if (!b) return a.score >= 0.5 ? a : null;
  return a.score >= 0.8 && a.score - b.score >= 0.2 ? a : null;
}

export interface FifoOrder {
  orderId: number;
  poDate: string | null;
  /** Balance still to supply (kg). */
  balanceKg: number;
  state: string | null;
}

/**
 * Laser orders, old data (Puja 06-12-2026): a voucher whose order cannot be told apart is put on the FIRST order of the
 * same state (PO date, then order id) up to its balance, the rest on the next one of that state – never across states.
 * What is left after the last order's balance goes on the last order (over-supply, said in the note). All "Assumed".
 */
export function fifoSplit(kg: number, orders: FifoOrder[]): { parts: { orderId: number; kg: number; share: number }[]; state: string | null; note: string } | null {
  if (!(kg > 0) || !orders.length) return null;
  const states = [...new Set(orders.map((o) => (o.state ?? '').trim().toUpperCase()).filter(Boolean))];
  if (states.length !== 1) return null;
  const q = [...orders].sort((a, b) => String(a.poDate ?? '9999').localeCompare(String(b.poDate ?? '9999')) || a.orderId - b.orderId);
  const parts: { orderId: number; kg: number; share: number }[] = [];
  let left = kg;
  for (const o of q) {
    if (left <= 0.0005) break;
    const take = Math.min(left, Math.max(0, o.balanceKg));
    if (take <= 0.0005) continue;
    parts.push({ orderId: o.orderId, kg: take, share: 0 });
    left -= take;
  }
  let note = `Assumed – first order executed first (${states[0]})`;
  if (left > 0.0005) {
    const last = q[q.length - 1];
    const p = parts.find((x) => x.orderId === last.orderId);
    if (p) p.kg += left;
    else parts.push({ orderId: last.orderId, kg: left, share: 0 });
    note += `; ${Math.round(left)} kg over the order balances put on the last order`;
  }
  for (const p of parts) p.share = Math.round((p.kg / kg) * 10000) / 10000;
  const diff = Math.round((1 - parts.reduce((t, p) => t + p.share, 0)) * 10000) / 10000;
  if (diff) parts[parts.length - 1].share = Math.round((parts[parts.length - 1].share + diff) * 10000) / 10000;
  return { parts, state: states[0], note };
}
