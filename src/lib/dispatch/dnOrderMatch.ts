// Tally delivery notes -> app orders (Puja 06-12-2026, fix list 9: "78 Tally delivery notes not in the app, plus 12
// with kg differences"). Pure – tests/dnOrderMatch.test.ts.
//
// Rules, in this order (the first rule that names orders decides):
//  1 REF       the Tally order ref on the delivery note – never overridden: only the order of that ref (PO no. / Tally
//              SO / saved alias); a ref that is not an app order = Fix ("never a duplicate order").
//  2 DISPATCH  an app dispatch of the same party within ± dupDays (same vehicle when both have one, else the only
//              dispatch of the party then) -> its order. A kg difference is SHOWN on the row (never hidden).
//  3 INVOICE   Tally sales invoices of the same party dated the note date … + invoiceDays, kg within tolPct, mapped to
//              one order (sales map) -> that order.
//  4 ORDER     same party + same state (both known) + PO not after the note + item / size fit + open balance that can
//              hold the kg -> one order = linked; several = Fix (scored).
// One order = auto-link (recorded); several = Fix with the candidates; none = Fix. Settings from acc_settings /
// recon_settings (never constants).

import { itemsFit, sizeKeys } from './unbilled';

export type DnRule = 'REF' | 'DISPATCH' | 'INVOICE' | 'ORDER';
export const DN_RULE_LABEL: Record<DnRule, string> = {
  REF: 'Tally order ref on the delivery note',
  DISPATCH: 'App dispatch of the same party and date',
  INVOICE: 'Tally sales invoice after the note (same party, kg)',
  ORDER: 'Same party + state, item and balance fit',
};
export const DN_AUTO_LABEL = (r: DnRule) => `Auto – ${DN_RULE_LABEL[r]}`;

export interface DnNote {
  key: string;
  no: string | null;
  date: string;
  party: string | null;
  /** State of the Tally party (GSTIN of its sales), null = not known. */
  partyState: string | null;
  orderRef: string | null;
  kg: number | null;
  items: string[];
  vehicle: string | null;
}
export interface DnOrder {
  id: number;
  po: string;
  parties: string[];
  state: string | null;
  poDate: string | null;
  open: boolean;
  items: string[];
  /** Balance still to supply (kg), null = not known. */
  balanceKg: number | null;
}
export interface DnDispatch {
  id: string;
  orderId: number;
  date: string;
  party: string | null;
  kg: number;
  vehicle: string | null;
}
export interface DnInvoice {
  id: string;
  no: string | null;
  date: string;
  party: string | null;
  kg: number;
  orderIds: number[];
}
export interface DnOpts {
  ordersOfRef: (ref: string) => number[];
  sameParty: (a: string | null, b: string | null) => boolean;
  dupDays: number;
  invoiceDays: number;
  tolPct: number;
}
export interface DnCandidate {
  orderId: number;
  rule: DnRule;
  why: string;
  score: number;
}
export interface DnMatch {
  state: 'LINK' | 'UNCLEAR' | 'NONE';
  rule: DnRule | null;
  orderId: number | null;
  candidates: DnCandidate[];
  why: string;
  refNotInApp: string | null;
  /** App dispatch kg vs the note (rule 2), shown on the row. */
  kgDiff: { appKg: number; diffPct: number } | null;
}

const day = (s: string) => Date.parse(`${s.slice(0, 10)}T00:00:00Z`) / 86_400_000;
const vkey = (s: string | null | undefined) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const stKey = (s: string | null | undefined) => String(s ?? '').toUpperCase().replace(/[^A-Z]/g, '').replace(/^ORISSA$/, 'ODISHA');
const within = (a: number, b: number, tolPct: number) => b > 0 && Math.abs(a - b) / b <= tolPct / 100;
const round1 = (n: number) => Math.round(n * 10) / 10;
/** A Tally ref that is really written ("–", NA, NIL = no ref). */
export const dnHasRef = (ref: string | null | undefined) => {
  const s = String(ref ?? '').trim();
  return !!s && !/^(?:[-–—.\s]+|N\.?\s?A\.?|NIL|NONE|NO)$/i.test(s);
};
const WORDS_STOP = new Set(['MS', 'GI', 'HDG', 'THE', 'AND', 'FOR', 'OF', 'ITEM', 'NOS', 'KG', 'SET', 'SETS', 'GALVANISED', 'GALVANIZED', 'FABRICATED', 'SUPPLY']);
const words = (s: string) => s.toUpperCase().split(/[^A-Z0-9]+/).filter((w) => w.length >= 2 && !WORDS_STOP.has(w));
/** Item fit 0..1: size keys when both name sizes, else the share of the note's item words found in the order. */
export function dnItemFit(noteItems: string[], orderItems: string[]): number {
  const a = noteItems.flatMap(sizeKeys);
  const b = orderItems.flatMap(sizeKeys);
  if (a.length && b.length) return itemsFit(noteItems, orderItems) ? 1 : 0;
  const w = new Set(noteItems.flatMap(words));
  if (!w.size) return 0.5;
  const o = new Set(orderItems.flatMap(words));
  let hit = 0;
  for (const x of w) if (o.has(x)) hit++;
  return hit / w.size;
}

function decide(c: DnCandidate[], rule: DnRule, whyOne: string, whyMany: string, kgDiff: DnMatch['kgDiff'] = null): DnMatch {
  const ids = [...new Set(c.map((x) => x.orderId))];
  if (ids.length === 1) return { state: 'LINK', rule, orderId: ids[0], candidates: c, why: whyOne, refNotInApp: null, kgDiff };
  return { state: 'UNCLEAR', rule, orderId: null, candidates: c.sort((a, b) => b.score - a.score), why: whyMany, refNotInApp: null, kgDiff: null };
}

export function matchDeliveryNote(n: DnNote, orders: DnOrder[], dispatches: DnDispatch[], invoices: DnInvoice[], o: DnOpts): DnMatch {
  const none = (why: string, c: DnCandidate[] = []): DnMatch => ({ state: c.length ? 'UNCLEAR' : 'NONE', rule: null, orderId: null, candidates: c, why, refNotInApp: null, kgDiff: null });
  // 1 Tally order ref – never overridden.
  if (dnHasRef(n.orderRef) && n.orderRef) {
    const ids = o.ordersOfRef(n.orderRef);
    if (ids.length) return decide(ids.map((id) => ({ orderId: id, rule: 'REF', why: `Tally order ref "${n.orderRef}"`, score: 1 })), 'REF', `Tally order ref "${n.orderRef}"`, `Tally order ref "${n.orderRef}" names ${ids.length} orders`);
    return { state: 'UNCLEAR', rule: 'REF', orderId: null, candidates: [], why: `Tally order ref "${n.orderRef}" is not an app order – create it from Tally / book the PO (never a duplicate)`, refNotInApp: n.orderRef, kgDiff: null };
  }
  const d0 = day(n.date);
  // 2 App dispatch of the same party around the date (vehicle when both have one).
  const near = dispatches.filter((d) => o.sameParty(d.party, n.party) && Math.abs(day(d.date) - d0) <= o.dupDays);
  const byVeh = n.vehicle ? near.filter((d) => d.vehicle && vkey(d.vehicle) === vkey(n.vehicle)) : [];
  const pick = byVeh.length ? byVeh : near.length && n.kg ? near.filter((d) => within(d.kg, n.kg!, o.tolPct)) : [];
  const disp = pick.length ? pick : near.length === 1 ? near : [];
  if (disp.length) {
    const kg = disp.reduce((t, d) => t + d.kg, 0);
    const diff = n.kg ? { appKg: Math.round(kg), diffPct: round1(((kg - n.kg) / n.kg) * 100) } : null;
    const c = disp.map((d) => ({ orderId: d.orderId, rule: 'DISPATCH' as const, why: `app dispatch of ${d.date}${d.vehicle ? ` (${d.vehicle})` : ''}, ${Math.round(d.kg)} kg`, score: byVeh.length ? 1 : 0.9 }));
    const kgNote = diff && Math.abs(diff.diffPct) > o.tolPct ? ` – kg differs: app ${diff.appKg} kg vs Tally ${Math.round(n.kg!)} kg (${diff.diffPct > 0 ? '+' : ''}${diff.diffPct} %)` : '';
    return decide(c, 'DISPATCH', `${c[0].why}${kgNote}`, `${new Set(c.map((x) => x.orderId)).size} orders dispatched to the party then`, diff && Math.abs(diff.diffPct) > o.tolPct ? diff : null);
  }
  // 3 Tally sales invoice after the note (same party, kg), mapped to an order.
  if (n.kg && n.kg > 0) {
    const inv = invoices.filter((i) => i.orderIds.length && o.sameParty(i.party, n.party) && day(i.date) >= d0 && day(i.date) <= d0 + o.invoiceDays && within(i.kg, n.kg!, o.tolPct));
    if (inv.length) {
      const c = inv.flatMap((i) => i.orderIds.map((id) => ({ orderId: id, rule: 'INVOICE' as const, why: `invoice ${i.no ?? i.id} of ${i.date}, ${Math.round(i.kg)} kg`, score: 0.9 })));
      return decide(c, 'INVOICE', c[0].why, `invoices of ${new Set(c.map((x) => x.orderId)).size} orders fit the kg`);
    }
  }
  // 4 Same party + state, PO not after the note, item fit, balance can hold the kg.
  if (!n.party) return none('No party on the delivery note');
  const pool = orders.filter((x) => x.parties.some((p) => o.sameParty(p, n.party)) && (!x.poDate || x.poDate <= n.date));
  const stateKnown = !!stKey(n.partyState);
  const sameSt = (x: DnOrder) => stateKnown && !!stKey(x.state) && stKey(x.state) === stKey(n.partyState);
  const otherSt = (x: DnOrder) => stateKnown && !!stKey(x.state) && stKey(x.state) !== stKey(n.partyState);
  const cands: DnCandidate[] = [];
  for (const x of pool) {
    if (otherSt(x)) continue;
    const fit = dnItemFit(n.items, x.items);
    if (fit === 0) continue;
    const holds = n.kg && x.balanceKg != null ? x.balanceKg >= n.kg * (1 - o.tolPct / 100) : null;
    if (holds === false) continue;
    const score = Math.round((0.4 + 0.3 * fit + (x.open ? 0.1 : 0) + (holds ? 0.1 : 0) + (sameSt(x) ? 0.1 : 0)) * 100) / 100;
    cands.push({ orderId: x.id, rule: 'ORDER', why: `same party${sameSt(x) ? ', same state' : ' (state not known)'}${x.poDate ? `, PO of ${x.poDate}` : ''}${holds ? `, balance ${Math.round(x.balanceKg!)} kg` : ''}, items ${Math.round(fit * 100)} % alike`, score });
  }
  cands.sort((a, b) => b.score - a.score);
  // Linked by itself only when exactly one order fits AND party, state, item and balance are all known to fit.
  const strict = cands.filter((c) => {
    const x = orders.find((y) => y.id === c.orderId)!;
    return sameSt(x) && x.open && n.kg && x.balanceKg != null && dnItemFit(n.items, x.items) >= 0.5;
  });
  if (strict.length === 1 && cands.length === 1) return decide(strict, 'ORDER', strict[0].why, '');
  if (cands.length) return none(`${cands.length} order(s) of the party could hold it – pick on Fix`, cands.slice(0, 10));
  return none(stateKnown ? 'No app dispatch, invoice or same-party, same-state order with this item and balance' : 'No app dispatch or invoice; the party state is not known (no GSTIN in its Tally sales)');
}
