/**
 * Steel stock: Tally (book) vs Factory (Puja 06-12-2026, Management Review "Steel stock now" / "Steel bought").
 * Tally is the book figure; the difference from the factory stock is split into gap lines, each with qty, value,
 * doc no., owner and a link:
 *   a PURCHASE_NOT_IN_TALLY  – factory receipt (GRN / inward) with no Tally purchase voucher (owner Accounts);
 *                              "vendor paid in Tally" when a Tally payment exists against the invoice / party
 *   b TALLY_NOT_IN_FACTORY   – Tally steel purchase with no factory receipt, or a party / item name that does not
 *                              map (owner Stores + Accounts; fix in the party / item mapping table)
 *   c CONSUMPTION_NOT_BOOKED – cut in the factory, no Tally stock journal for it (owner Accounts), per month
 *   d DISPATCH_DIFF          – invoiced / dispatched kg in the app ≠ Tally sales qty (owner Billing)
 *   e SCRAP_DIFF             – scrap sale booked on one side only (owner Accounts)
 *   f UNEXPLAINED            – what is left; escalated to Puja above STEEL_GAP_ESCALATE_PCT (acc_settings, 2 %)
 * Effect sign: + = makes Tally higher than the factory (Tally − factory). Pure.
 */
import { isSteelItem, sameParty } from '@/lib/stores/tallyIncoming';
import { sameBill } from './docMatch';

export type SteelGapKind = 'PURCHASE_NOT_IN_TALLY' | 'TALLY_NOT_IN_FACTORY' | 'CONSUMPTION_NOT_BOOKED' | 'DISPATCH_DIFF' | 'SCRAP_DIFF' | 'UNEXPLAINED';
export const STEEL_GAP: Record<SteelGapKind, { letter: string; label: string; owner: string }> = {
  PURCHASE_NOT_IN_TALLY: { letter: 'a', label: 'Purchase entry pending in Tally', owner: 'Accounts' },
  TALLY_NOT_IN_FACTORY: { letter: 'b', label: 'Not mapped – Tally purchase with no factory receipt / name mismatch', owner: 'Stores + Accounts' },
  CONSUMPTION_NOT_BOOKED: { letter: 'c', label: 'Consumption / production not booked in Tally', owner: 'Accounts' },
  DISPATCH_DIFF: { letter: 'd', label: 'Dispatch / sales not matched', owner: 'Billing' },
  SCRAP_DIFF: { letter: 'e', label: 'Scrap / inter-company not booked on one side', owner: 'Accounts' },
  UNEXPLAINED: { letter: 'f', label: 'Unexplained', owner: 'Puja' },
};

export interface FactoryReceipt {
  id: number;
  receiptNo: string;
  date: string;
  supplier: string | null;
  invoiceNo: string | null;
  kg: number;
  rate: number | null;
  href: string;
  /** Our PO no. (Tally order ref) on the receipt – optional rule 3 (monthly purchase MIS: bought-out receipts without an
   *  invoice no.). The steel check does not pass it. */
  poRef?: string | null;
  /** ₹ amount of a receipt without a weight (emergency / small cash buy, monthly purchase MIS) – optional rule 4. */
  amountRs?: number | null;
}
export interface TallyPurchase {
  key: string;
  voucherNo: string | null;
  date: string;
  party: string | null;
  invoiceNo: string | null;
  kg: number;
  amount: number;
  href: string;
  /** Item name not read as a steel section (kg unknown / not mapped). */
  itemUnmapped?: boolean;
  /** Tally order ref (our PO no.) – used only by rule 3 (receipts with a poRef). */
  orderRef?: string | null;
}
export interface TallyPayment {
  party: string | null;
  billRef: string | null;
  date: string;
  amount: number;
  voucherNo: string | null;
}
export interface MonthKg {
  month: string;
  kg: number;
}
export interface DocKg {
  doc: string;
  date: string | null;
  party: string | null;
  appKg: number;
  tallyKg: number;
  href: string;
  /** Tally billed in a non-weight unit (PCS / SET / NOS): kg not comparable – listed for the mapping review, no kg effect. */
  tallyUnit?: string | null;
  /** Source reference for the Fix screen (e.g. inv:12, ts:345). */
  ref?: string | null;
}

export interface SteelGapLine {
  /** Stable row key (kind|doc) – the Fix record key. */
  key: string;
  /** Source reference for the Fix screen: rc:<receipt>, tp:<tally purchase>, pair:<receipt>|<tally>, month:YYYY-MM, inv:/ts:/sc:/tsc:<id>. */
  ref: string | null;
  /** Closed by a Fix (no longer counted in the explained difference). */
  closed?: boolean;
  /** Billed vs actual within the tolerance, summed per month (Puja 06-12-2026: sale 5 MT in Tally, 4.98 MT out of the
   *  factory = stock reduced by 4.98) – explained automatically, no Fix needed. */
  autoOk?: boolean;
  /** autoOk lines only: the difference as a profit adjustment (Puja 06-12-2026 "shown as a profit adjustment only"):
   *  sales / scrap billed more than sent = gain (+), purchases billed more than received = loss (−). */
  profitRs?: number | null;
  /** Dated before the opening-stock date (Puja 06-12-2026): "Before app – for information", never a gap / counted. */
  beforeApp?: boolean;
  kind: SteelGapKind;
  letter: string;
  label: string;
  owner: string;
  date: string | null;
  doc: string;
  party: string | null;
  kg: number;
  /** Effect on (Tally − factory) in kg. */
  effectKg: number;
  valueRs: number | null;
  note: string;
  href: string | null;
  /** Second link (the other side), when there is one. */
  href2?: string | null;
}

export interface SteelReconInput {
  tally: { asOn: string | null; kg: number | null; lastDataDate: string | null };
  factory: { kg: number; parts: { label: string; kg: number }[] };
  receipts: FactoryReceipt[];
  purchases: TallyPurchase[];
  payments: TallyPayment[];
  cutByMonth: MonthKg[];
  tallyConsumedByMonth: MonthKg[];
  dispatch: DocKg[];
  scrap: DocKg[];
  /** Party name -> app name (party map); identity when unmapped. */
  partyOf: (name: string | null) => string | null;
  /** Average Tally steel purchase ₹/kg of the period, for values where the line has no own rate. */
  avgRate: number | null;
  matchDays: number;
  qtyTolPct: number;
  escalatePct: number;
  /** Sales / scrap bills: billed kg vs actual kg up to this % = profit adjustment only; above = flagged gap line
   *  (Puja 06-12-2026, acc_settings BILLING_DIFF_FLAG_PCT, 5 %). */
  billingFlagPct: number;
  today: string;
  /** Row keys closed by a Fix (Puja 06-12-2026): shown as closed, not counted. */
  closedKeys?: Set<string>;
  /** Opening-stock date (acc_settings STEEL_STOCK_FROM, 24-11-2026): the comparison starts here; older documents are
   *  listed "Before app – for information" only. */
  fromDate?: string | null;
}

export interface SteelReconResult {
  loaded: boolean;
  notLoadedText: string | null;
  tallyKg: number | null;
  factoryKg: number;
  diffKg: number | null;
  diffPct: number | null;
  lines: SteelGapLine[];
  byKind: Record<SteelGapKind, { count: number; effectKg: number; valueRs: number }>;
  unexplainedKg: number | null;
  /** Sum of the billed-vs-actual profit adjustments (within tolerance); null when no rate is known. */
  profitAdjRs: number | null;
  profitAdjLines: number;
  escalate: boolean;
  matched: { receipt: string; voucher: string; how: string }[];
}

const r1 = (n: number) => Math.round(n * 10) / 10;
export const normDoc = (s: string | null | undefined) => String(s ?? '').toUpperCase().replace(/^0+/, '').replace(/[^A-Z0-9]/g, '').replace(/^0+/, '');
export { billCore, sameBill } from './docMatch';
const normParty = (s: string | null | undefined) => String(s ?? '').toUpperCase().replace(/M\/S\.?/g, '').replace(/\b(PVT|PRIVATE|LTD|LIMITED|CO|COMPANY|THE)\b/g, '').replace(/[^A-Z0-9]/g, '');
const days = (a: string, b: string) => Math.round((Date.parse(a) - Date.parse(b)) / 86400000);
const dmy = (d: string | null) => (d ? d.split('-').reverse().join('-') : '');

/**
 * Factory receipt ↔ Tally purchase – the one received-not-booked matching (steel check / Accounts daily mail and the
 * monthly purchase MIS): 1. same party and invoice no.; 2. same party, kg within tolerance, dates close. Only for
 * receipts that carry them (MIS): 3. same party + our PO no. as the Tally order ref, voucher not before the receipt −
 * matchDays; 4. a receipt without kg (cash buy): same party, voucher ₹ within the tolerance, dates close.
 */
export function matchReceipts(receipts: FactoryReceipt[], purchases: TallyPurchase[], partyOf: SteelReconInput['partyOf'], matchDays: number, tolPct: number) {
  const used = new Set<string>();
  const pairs: { r: FactoryReceipt; p: TallyPurchase[]; how: 'INVOICE' | 'PARTY_KG' | 'PO_REF' | 'AMOUNT' }[] = [];
  const left: FactoryReceipt[] = [];
  const pk = (s: string | null) => normParty(partyOf(s) ?? s);
  // 1. invoice no. (a Tally voucher can have several lines: all of them)
  for (const r of receipts) {
    const inv = normDoc(r.invoiceNo);
    const party = (p: TallyPurchase) => !!(r.supplier && p.party && (pk(p.party) === pk(r.supplier) || pk(p.party).includes(pk(r.supplier)) || pk(r.supplier).includes(pk(p.party)) || sameParty(partyOf(p.party) ?? p.party, r.supplier)));
    const hits = inv ? purchases.filter((p) => !used.has(p.key) && (sameBill(r.invoiceNo, p.invoiceNo, party(p)) && (party(p) || !r.supplier || !p.party))) : [];
    hits.sort((a, b) => Number(normDoc(b.invoiceNo) === inv) - Number(normDoc(a.invoiceNo) === inv));
    if (hits.length) {
      const v = hits[0].voucherNo;
      const bill = hits[0].invoiceNo;
      const same = purchases.filter((p) => !used.has(p.key) && p.voucherNo === v && normDoc(p.invoiceNo) === normDoc(bill));
      same.forEach((p) => used.add(p.key));
      pairs.push({ r, p: same, how: 'INVOICE' });
    } else left.push(r);
  }
  // 2. party + kg + date (a receipt without kg but with a ₹ amount – cash buy – goes to rule 4)
  const rest: FactoryReceipt[] = [];
  for (const r of left) {
    const cand =
      r.kg > 0 || r.amountRs == null
        ? purchases
            .filter((p) => !used.has(p.key) && r.supplier && p.party && pk(p.party) === pk(r.supplier) && Math.abs(days(p.date, r.date)) <= matchDays && p.kg > 0 && Math.abs(p.kg - r.kg) <= Math.max(1, (r.kg * tolPct) / 100))
            .sort((a, b) => Math.abs(days(a.date, r.date)) - Math.abs(days(b.date, r.date)))
        : [];
    if (cand[0]) {
      used.add(cand[0].key);
      pairs.push({ r, p: [cand[0]], how: 'PARTY_KG' });
    } else rest.push(r);
  }
  // Rules 3 and 4 run only for receipts that carry a PO no. / a ₹ amount (the steel check passes neither).
  const voucherLines = (p: TallyPurchase) => purchases.filter((x) => !used.has(x.key) && x.voucherNo === p.voucherNo && x.date === p.date && pk(x.party) === pk(p.party));
  // 3. party + our PO no. (Tally order ref): all lines of the nearest voucher dated on or after the receipt − matchDays
  const rest3: FactoryReceipt[] = [];
  for (const r of rest) {
    const ref = normDoc(r.poRef);
    const cand =
      ref && r.supplier
        ? purchases
            .filter((p) => !used.has(p.key) && p.party && pk(p.party) === pk(r.supplier) && normDoc(p.orderRef) === ref && days(p.date, r.date) >= -matchDays)
            .sort((a, b) => Math.abs(days(a.date, r.date)) - Math.abs(days(b.date, r.date)))
        : [];
    if (cand[0]) {
      const same = voucherLines(cand[0]);
      same.forEach((p) => used.add(p.key));
      pairs.push({ r, p: same, how: 'PO_REF' });
    } else rest3.push(r);
  }
  // 4. receipt without kg (cash buy): party + voucher ₹ within the tolerance + date
  const rest4: FactoryReceipt[] = [];
  for (const r of rest3) {
    const amt = r.amountRs ?? 0;
    let hit: TallyPurchase[] | null = null;
    if (r.kg <= 0 && amt > 0 && r.supplier) {
      const seen = new Set<string>();
      let best: { lines: TallyPurchase[]; gap: number } | null = null;
      for (const p of purchases) {
        if (used.has(p.key) || !p.party || pk(p.party) !== pk(r.supplier) || Math.abs(days(p.date, r.date)) > matchDays) continue;
        const vk = `${p.voucherNo}|${p.date}|${pk(p.party)}`;
        if (seen.has(vk)) continue;
        seen.add(vk);
        const lines = voucherLines(p);
        const total = lines.reduce((t, x) => t + x.amount, 0);
        const gap = Math.abs(days(p.date, r.date));
        if (Math.abs(total - amt) <= Math.max(1, (amt * tolPct) / 100) && (!best || gap < best.gap)) best = { lines, gap };
      }
      hit = best?.lines ?? null;
    }
    if (hit) {
      hit.forEach((p) => used.add(p.key));
      pairs.push({ r, p: hit, how: 'AMOUNT' });
    } else rest4.push(r);
  }
  return { pairs, receiptsOnly: rest4, tallyOnly: purchases.filter((p) => !used.has(p.key)) };
}

/** Steel-check document text of a factory receipt (the gap line's doc; its Fix key is steelLineKey({ kind, doc })). */
export const receiptGapDoc = (r: Pick<FactoryReceipt, 'receiptNo' | 'invoiceNo'>) => `Receipt ${r.receiptNo}${r.invoiceNo ? ` · inv ${r.invoiceNo}` : ''}`;

/**
 * Tally purchase line taken into the steel receipt matching: an RM steel item, a steel-looking item / ledger name, or a
 * voucher whose supplier bill no. is on a factory receipt of the same party (Puja 06-12-2026: "Tally invoice no. should
 * have matched"). Same rule for the steel check and the monthly purchase MIS.
 */
export function steelMatchCandidate(
  p: { itemName: string | null; ledgerName: string | null; invoiceNo: string | null; party: string | null },
  receipts: Pick<FactoryReceipt, 'invoiceNo' | 'supplier'>[],
  isRm: (name: string | null | undefined) => boolean,
  partyOf: SteelReconInput['partyOf'],
): boolean {
  if (isRm(p.itemName) || isSteelItem(p.itemName ?? p.ledgerName)) return true;
  return !!p.invoiceNo && receipts.some((r) => sameBill(r.invoiceNo, p.invoiceNo, sameParty(partyOf(p.party) ?? p.party, r.supplier)));
}

function paidNote(r: FactoryReceipt, payments: TallyPayment[], partyOf: SteelReconInput['partyOf']): string {
  const inv = normDoc(r.invoiceNo);
  const byBill = inv ? payments.filter((p) => normDoc(p.billRef) === inv || normDoc(p.billRef).endsWith(inv)) : [];
  if (byBill.length) return `Vendor PAID in Tally against this invoice (payment ${byBill.map((p) => `${p.voucherNo ?? '?'} ${dmy(p.date)} ₹${Math.round(p.amount).toLocaleString('en-IN')}`).join(', ')}) but the purchase is not booked – stock missing from the books`;
  const sup = normParty(partyOf(r.supplier) ?? r.supplier);
  const after = sup ? payments.filter((p) => normParty(partyOf(p.party) ?? p.party) === sup && p.date >= r.date) : [];
  if (after.length) return `Party paid in Tally after this receipt (₹${Math.round(after.reduce((t, p) => t + p.amount, 0)).toLocaleString('en-IN')} in ${after.length} payment(s)) – check whether this invoice was paid without its purchase voucher`;
  return 'No Tally payment found for this invoice yet';
}

type LineIn = Omit<SteelGapLine, 'key' | 'ref' | 'closed'> & { ref?: string | null };
export const steelLineKey = (l: { kind: string; doc: string }) => `${l.kind}|${l.doc}`;

export function steelRecon(i: SteelReconInput): SteelReconResult {
  const lines: SteelGapLine[] = [];
  // Differences within the tolerance: still a real stock difference (factory moves the actual kg, Tally the billed kg),
  // so they are counted – one auto line per gap type and month, never left in "unexplained".
  const before = (d: string | null | undefined) => !!i.fromDate && !!d && d < i.fromDate;
  const small = new Map<string, { kind: SteelGapKind; month: string; effect: number; docs: number; beforeApp: boolean }>();
  const addSmall = (kind: SteelGapKind, date: string | null, d: number) => {
    if (Math.abs(d) < 0.5) return;
    const month = (date ?? i.tally.asOn ?? '').slice(0, 7) || 'no date';
    const b = before(date);
    const k = `${kind}|${b ? 'BEFORE|' : ''}${month}`;
    const c = small.get(k) ?? { kind, month, effect: 0, docs: 0, beforeApp: b };
    c.effect += d;
    c.docs++;
    small.set(k, c);
  };
  const push = (l: LineIn) => {
    const key = steelLineKey(l);
    lines.push({ ...l, key, ref: l.ref ?? null, ...(i.closedKeys?.has(key) ? { closed: true } : {}), ...(before(l.date) ? { beforeApp: true, owner: 'Before app – for information' } : {}) });
  };
  // A bill on both sides: up to billingFlagPct = profit adjustment only; one side missing = always a gap.
  const billPct = (a: number, t: number) => (Math.max(a, t) > 0 ? (Math.abs(a - t) / Math.max(a, t)) * 100 : 0);
  const billFlag = (a: number, t: number, d: number) => (a > 0 && t > 0 ? billPct(a, t) > i.billingFlagPct && Math.abs(d) > 1 : Math.abs(d) > Math.max(1, (Math.max(a, t) * i.qtyTolPct) / 100));
  const billNote = (what: string, a: number, t: number) => `Billing differs by more than ${i.billingFlagPct} %: ${what.toLowerCase()} ${r1(a)} kg, billed in Tally ${r1(t)} kg (${Math.round(billPct(a, t) * 10) / 10} %) – check the bill / weighment`;
  const val = (kg: number, rate: number | null) => (rate ?? i.avgRate) != null ? Math.round(kg * (rate ?? i.avgRate)!) : null;
  const m = matchReceipts(i.receipts, i.purchases, i.partyOf, i.matchDays, i.qtyTolPct);
  // a. factory receipts with no Tally purchase (older ones first)
  for (const r of m.receiptsOnly) {
    push({ ref: `rc:${r.id}`, kind: 'PURCHASE_NOT_IN_TALLY', ...STEEL_GAP.PURCHASE_NOT_IN_TALLY, date: r.date, doc: receiptGapDoc(r), party: r.supplier, kg: r1(r.kg), effectKg: -r1(r.kg), valueRs: val(r.kg, r.rate), note: paidNote(r, i.payments, i.partyOf), href: r.href });
  }
  // matched with a kg difference beyond tolerance: the difference is a purchase gap too
  for (const pr of m.pairs) {
    const tk = pr.p.reduce((t, p) => t + p.kg, 0);
    const d = tk - pr.r.kg;
    if (Math.abs(d) > Math.max(1, (pr.r.kg * i.qtyTolPct) / 100)) {
      const kind: SteelGapKind = d < 0 ? 'PURCHASE_NOT_IN_TALLY' : 'TALLY_NOT_IN_FACTORY';
      push({ ref: `pair:${pr.r.id}|${pr.p[0].key}`, kind, ...STEEL_GAP[kind], date: pr.r.date, doc: `Receipt ${pr.r.receiptNo} ↔ Tally ${pr.p[0].voucherNo ?? '?'}`, party: pr.r.supplier, kg: r1(Math.abs(d)), effectKg: r1(d), valueRs: val(Math.abs(d), pr.r.rate), note: `Factory ${r1(pr.r.kg)} kg, Tally ${r1(tk)} kg on the same invoice`, href: pr.r.href, href2: pr.p[0].href });
    } else addSmall(d < 0 ? 'PURCHASE_NOT_IN_TALLY' : 'TALLY_NOT_IN_FACTORY', pr.r.date, d);
  }
  // b. Tally purchases with no factory receipt / unmapped item
  for (const p of m.tallyOnly) {
    push({ ref: `tp:${p.key}`, kind: 'TALLY_NOT_IN_FACTORY', ...STEEL_GAP.TALLY_NOT_IN_FACTORY, date: p.date, doc: `Tally ${p.voucherNo ?? '?'}${p.invoiceNo ? ` · inv ${p.invoiceNo}` : ''}`, party: p.party, kg: r1(p.kg), effectKg: r1(p.kg), valueRs: Math.round(p.amount), note: p.itemUnmapped ? 'Tally item name not read as a steel section – map the item' : 'No factory receipt for this invoice – receipt not entered, or the party / invoice no. differs (party map)', href: p.href });
  }
  // c. consumption per month: factory cut kg vs Tally stock-journal consumption
  const months = [...new Set([...i.cutByMonth.map((x) => x.month), ...i.tallyConsumedByMonth.map((x) => x.month)])].sort();
  for (const mo of months) {
    const cut = i.cutByMonth.find((x) => x.month === mo)?.kg ?? 0;
    const tc = i.tallyConsumedByMonth.find((x) => x.month === mo)?.kg ?? 0;
    const d = cut - tc;
    if (Math.abs(d) > Math.max(1, (Math.max(cut, tc) * i.qtyTolPct) / 100)) {
      push({ ref: `month:${mo}`, kind: 'CONSUMPTION_NOT_BOOKED', ...STEEL_GAP.CONSUMPTION_NOT_BOOKED, date: `${mo}-01`, doc: `Month ${mo}`, party: null, kg: r1(Math.abs(d)), effectKg: r1(d), valueRs: val(Math.abs(d), null), note: `Cut in the factory ${r1(cut)} kg, Tally stock journal ${r1(tc)} kg${tc === 0 ? ' (no stock journal booked)' : ''}`, href: `/production/daily/list?month=${mo}`, href2: '/accounts/tally?t=tl_stock_journal' });
    }
  }
  // d. dispatch / sales (billed vs actual may differ, e.g. billed in pcs instead of sets – Puja 06-12-2026: listed for a
  // proper mapping review, never counted as a kg difference)
  for (const x of i.dispatch) {
    if (x.tallyUnit) {
      push({ ref: x.ref, kind: 'DISPATCH_DIFF', ...STEEL_GAP.DISPATCH_DIFF, date: x.date, doc: x.doc, party: x.party, kg: r1(x.appKg), effectKg: 0, valueRs: null, note: `Billed in Tally in ${x.tallyUnit}, not kg – billed vs actual can differ; review the kg-per-${x.tallyUnit.toLowerCase()} mapping (BOM / sqm per set) so the stock reco is right. App ${r1(x.appKg)} kg`, href: x.href });
      continue;
    }
    const d = x.appKg - x.tallyKg;
    if (billFlag(x.appKg, x.tallyKg, d)) {
      push({ ref: x.ref, kind: 'DISPATCH_DIFF', ...STEEL_GAP.DISPATCH_DIFF, date: x.date, doc: x.doc, party: x.party, kg: r1(Math.abs(d)), effectKg: r1(d), valueRs: val(Math.abs(d), null), note: x.tallyKg === 0 ? `Dispatched ${r1(x.appKg)} kg in the app, not in Tally sales` : x.appKg === 0 ? `Tally sales ${r1(x.tallyKg)} kg, not in the app` : billNote('Sent', x.appKg, x.tallyKg), href: x.href });
    } else addSmall('DISPATCH_DIFF', x.date, d);
  }
  // e. scrap
  for (const x of i.scrap) {
    const d = x.appKg - x.tallyKg;
    if (billFlag(x.appKg, x.tallyKg, d)) {
      push({ ref: x.ref, kind: 'SCRAP_DIFF', ...STEEL_GAP.SCRAP_DIFF, date: x.date, doc: x.doc, party: x.party, kg: r1(Math.abs(d)), effectKg: r1(d), valueRs: val(Math.abs(d), null), note: x.tallyKg === 0 ? `Scrap sold ${r1(x.appKg)} kg in the factory, not in Tally` : x.appKg === 0 ? `Tally scrap sale ${r1(x.tallyKg)} kg, not in the factory register` : billNote('Weighed', x.appKg, x.tallyKg), href: x.href });
    } else addSmall('SCRAP_DIFF', x.date, d);
  }
  for (const s of small.values()) {
    if (Math.abs(s.effect) < 0.5) continue;
    const sale = s.kind === 'DISPATCH_DIFF' || s.kind === 'SCRAP_DIFF';
    const what = s.kind === 'DISPATCH_DIFF' ? 'sales: factory outward (actual) vs Tally billed' : s.kind === 'SCRAP_DIFF' ? 'scrap: factory weight vs Tally billed' : 'purchases: factory received vs Tally billed';
    // effect = factory − Tally. Sales billed more than sent (effect < 0) = gain; purchases billed more than received (effect < 0) = loss.
    const v = val(Math.abs(s.effect), null);
    const profitRs = v == null ? null : (sale ? -1 : 1) * Math.sign(s.effect) * v;
    lines.push({ key: `${s.kind}|SMALL|${s.beforeApp ? 'BEFORE|' : ''}${s.month}`, ref: null, autoOk: true, profitRs, ...(s.beforeApp ? { beforeApp: true } : {}), kind: s.kind, ...STEEL_GAP[s.kind], label: `Profit adjustment – billed vs actual weight (${sale ? (s.kind === 'SCRAP_DIFF' ? 'scrap' : 'sales') : 'purchases'})`, owner: 'Auto', date: `${s.month}-01`, doc: `Billed vs actual – ${s.month}`, party: null, kg: r1(Math.abs(s.effect)), effectKg: r1(s.effect), valueRs: val(Math.abs(s.effect), null), note: `${s.docs} document(s) within ±${sale ? i.billingFlagPct : i.qtyTolPct} % – ${what}. Stock moves by the actual kg in the factory and the billed kg in Tally; shown only as a profit adjustment, not a stock gap (Auto – within Puja rules).`, href: null });
  }
  const loaded = i.tally.kg != null;
  const diff = loaded ? r1(i.tally.kg! - i.factory.kg) : null;
  const explained = lines.reduce((t, l) => t + (l.closed || l.beforeApp ? 0 : l.effectKg), 0);
  const unexplained = diff == null ? null : r1(diff - explained);
  const base = Math.max(i.tally.kg ?? 0, i.factory.kg);
  const escalate = unexplained != null && base > 0 && (Math.abs(unexplained) / base) * 100 > i.escalatePct;
  if (unexplained != null && Math.abs(unexplained) >= 1) {
    push({ kind: 'UNEXPLAINED', ...STEEL_GAP.UNEXPLAINED, owner: escalate ? 'Puja (escalated)' : 'Accounts + Stores', date: i.tally.asOn, doc: `Tally stock ${dmy(i.tally.asOn)} vs factory now`, party: null, kg: r1(Math.abs(unexplained)), effectKg: unexplained, valueRs: val(Math.abs(unexplained), null), note: `${escalate ? `Above ${i.escalatePct} % of stock – escalated to Puja. ` : ''}Left after a–e: opening stock difference${i.fromDate ? ` (opening stock ${dmy(i.fromDate)} – older documents are before the app, for information only)` : ''}, physical count, or entries outside the loaded period`, href: '/receive?home=stock' });
  }
  const byKind = Object.fromEntries((Object.keys(STEEL_GAP) as SteelGapKind[]).map((k) => [k, { count: 0, effectKg: 0, valueRs: 0 }])) as SteelReconResult['byKind'];
  for (const l of lines) {
    if (l.closed || l.autoOk || l.beforeApp) continue;
    byKind[l.kind].count++;
    byKind[l.kind].effectKg = r1(byKind[l.kind].effectKg + l.effectKg);
    byKind[l.kind].valueRs += l.valueRs ?? 0;
  }
  return {
    loaded,
    notLoadedText: loaded ? null : `Tally stock not loaded – last data up to ${i.tally.lastDataDate ? dmy(i.tally.lastDataDate) : 'none loaded yet'}`,
    tallyKg: i.tally.kg,
    factoryKg: r1(i.factory.kg),
    diffKg: diff,
    diffPct: diff != null && base > 0 ? Math.round((diff / base) * 1000) / 10 : null,
    lines,
    byKind,
    unexplainedKg: unexplained,
    profitAdjRs: lines.some((l) => l.autoOk && !l.beforeApp && l.profitRs == null) ? null : lines.reduce((t, l) => t + (l.autoOk && !l.beforeApp ? (l.profitRs ?? 0) : 0), 0),
    profitAdjLines: lines.filter((l) => l.autoOk && !l.beforeApp).length,
    escalate,
    matched: m.pairs.map((p) => ({ receipt: p.r.receiptNo, voucher: p.p[0].voucherNo ?? '?', how: p.how })),
  };
}
