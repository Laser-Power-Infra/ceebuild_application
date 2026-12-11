/**
 * Monthly purchase MIS (Puja 11-12-2026: "Fix the monthly purchase MIS – why is there no data?"). The old MIS read only
 * the purchase-proposal flow (purchase_proposals), which is not how purchases are recorded, so it was empty.
 *
 * Basis = Tally purchase vouchers (T05, tl_purchase) dated in the month. App receipts of the month that are NOT yet
 * booked in Tally – RM receipts (GRN), bought-out receipts, emergency / small cash buys – are ADDED to the figures
 * (totals, by supplier, by category), each marked "Bill pending – not yet booked in Tally" (Puja 11-12-2026, final rule).
 * Booked or not = the one received-not-booked matching (matchReceipts of the steel check / Accounts daily mail).
 * A bill-pending receipt is valued at its PO / indent line rate × kg; no rate = "rate not set" (in MT, not in ₹).
 * Month without Tally T05 = the Tally part is "–" + "Tally T05 not loaded"; the app receipts still show, bill pending.
 *
 * Plus the app's own purchase records of the month: POs placed (indent lines with a Tally PO no., mail POs included),
 * RM received (GRN lots: MT, on time vs the line's delivery date + VENDOR_LATE_DAYS, lot decisions), POs pending,
 * emergency / small cash buys. Pure – the server loads the rows (src/modules/purchaseExtras/server/monthlyMis.ts).
 */
import { kgOfQty } from '@/lib/finance/takeover';
import { purchaseHead } from '@/lib/finance/profit';
import { sectionSig } from '@/lib/finance/reconcile';
import { cleanItem, isSteelItem } from '@/lib/stores/tallyIncoming';
import { categoryLabel } from '@/lib/fix/genericSteel';
import { matchReceipts, steelLineKey, steelMatchCandidate, type FactoryReceipt, type TallyPurchase } from '@/lib/finance/steelRecon';
import { nameKey } from './extras';

export const BILL_PENDING = 'Bill pending – not yet booked in Tally';
export const T05_NOT_LOADED = 'Tally T05 not loaded';

// ------------------------------------------------------------------ categories
export type MisGroup = 'STEEL' | 'BOUGHT_OUT' | 'ZINC' | 'CONSUMABLE' | 'JOB_WORK' | 'FREIGHT' | 'TESTING' | 'OTHER';
export interface MisCategory {
  key: string;
  label: string;
  group: MisGroup;
}
const C = (key: string, label: string, group: MisGroup): MisCategory => ({ key, label, group });
export const MIS_CAT = {
  STEEL_UNMAPPED: C('STEEL:UNMAPPED', 'Steel / RM – item not mapped', 'STEEL'),
  BOUGHT_OUT: C('BOUGHT_OUT', 'Bought-out (fasteners / hardware)', 'BOUGHT_OUT'),
  ZINC: C('ZINC', 'Zinc', 'ZINC'),
  CONSUMABLE: C('CONSUMABLE', 'Consumables / spares', 'CONSUMABLE'),
  JOB_WORK: C('JOB_WORK', 'Job work / galvanising charges', 'JOB_WORK'),
  FREIGHT: C('FREIGHT', 'Freight / transport', 'FREIGHT'),
  TESTING: C('TESTING', 'Testing / inspection', 'TESTING'),
  OTHER: C('OTHER', 'Other', 'OTHER'),
} as const;

/** Steel category of a section family (FLAT → "Steel / RM – Flat"); no family = "item not mapped". */
export const steelCategory = (family: string | null | undefined): MisCategory => (family ? C(`STEEL:${family}`, categoryLabel(family), 'STEEL') : MIS_CAT.STEEL_UNMAPPED);

const BO_RE = /\b(BOLTS?|NUTS?|WASHERS?|SCREWS?|FASTENERS?|HARDWARES?|ANCHORS?|U[\s-]?BOLTS?|EYE\s*BOLTS?|INSULATORS?|JUNCTION\s*BOX(ES)?|DANGER\s*PLATES?|NUMBER\s*PLATES?|SHACKLES?|TURN\s*BUCKLES?)\b/i;
const ZINC_RE = /\b(ZINC|SPELTER)\b/i;
const JW_RE = /job\s*-?\s*work|galvani[sz]|\bhdg\b.*charge|labou?r\s*charge|fabrication\s*charge|processing\s*charge|threading\s*charge|machining\s*charge/i;

/**
 * Category of a Tally purchase line: RM steel item (saved item map first, then the name rule) → its section family;
 * else zinc, job work, bought-out, freight, testing, consumables (src/lib/finance/profit purchaseHead); a steel-looking
 * name not read as a section = "Steel / RM – item not mapped"; the rest Other.
 */
export function tallyLineCategory(l: { itemName: string | null; ledgerName: string | null; narration: string | null; rm: boolean; notSteel?: boolean }): MisCategory {
  const item = l.itemName ?? '';
  // Zinc / fastener / consumable words beat the section read ("Welding electrode 3.15" reads as ROD 3.15).
  const notSteelWords = ZINC_RE.test(item) || BO_RE.test(item) || /electrode|welding\s*rod|grinding|cutting\s*wheel|\bpaint|thinner|oxygen|consumable/i.test(item);
  if (l.rm && !notSteelWords) return steelCategory(sectionSig(cleanItem(item)).family);
  const all = `${l.ledgerName ?? ''} | ${item} | ${l.narration ?? ''}`;
  if (ZINC_RE.test(all)) return MIS_CAT.ZINC;
  if (JW_RE.test(all)) return MIS_CAT.JOB_WORK;
  if (BO_RE.test(item || (l.ledgerName ?? ''))) return MIS_CAT.BOUGHT_OUT;
  const h = purchaseHead(l);
  if (h === 'FREIGHT_IN' || h === 'FREIGHT_OUT') return MIS_CAT.FREIGHT;
  if (h === 'TESTING') return MIS_CAT.TESTING;
  if (h === 'CONSUMABLE') return MIS_CAT.CONSUMABLE;
  if (!l.notSteel && isSteelItem(item || l.ledgerName)) return MIS_CAT.STEEL_UNMAPPED;
  return MIS_CAT.OTHER;
}

/** Category of an emergency / small cash buy from its purchase category (RM, FASTENER, CONSUMABLE …). */
export function cashCategory(category: string | null | undefined): MisCategory {
  const c = String(category ?? '').toUpperCase();
  if (c === 'RM') return MIS_CAT.STEEL_UNMAPPED;
  if (c === 'FASTENER' || c === 'EARTHING') return MIS_CAT.BOUGHT_OUT;
  if (c === 'CONSUMABLE' || c === 'TOOLING' || c === 'SPARE') return MIS_CAT.CONSUMABLE;
  return MIS_CAT.OTHER;
}

// ------------------------------------------------------------------ small helpers
const r1 = (n: number) => Math.round(n * 10) / 10;
const r0 = (n: number) => Math.round(n);
const days = (a: string, b: string) => Math.round((Date.parse(a) - Date.parse(b)) / 86_400_000);
const inMonth = (d: string | null | undefined, month: string) => !!d && d.slice(0, 7) === month;
export const monthEnd = (month: string) => {
  const d = new Date(`${month}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + 1);
  d.setUTCDate(0);
  return d.toISOString().slice(0, 10);
};
export const supplierKey = (name: string | null | undefined) => nameKey(String(name ?? '')) || 'NONE';

/**
 * Value of an app purchase line / receipt at its PO rate: Rs/kg × kg, or Rs/unit × qty (NOS / SET …). Null = rate not
 * set (or the kg / qty it is on is not known).
 */
export function lineValue(o: { kg: number | null; qty: number | null; rate: number | null; rateUnit: string | null }): number | null {
  if (o.rate === null || !(o.rate > 0)) return null;
  const u = String(o.rateUnit ?? 'KG').toUpperCase();
  if (u === 'KG') return o.kg !== null ? Math.round(o.kg * o.rate * 100) / 100 : null;
  if (u === 'MT') return o.kg !== null ? Math.round((o.kg / 1000) * o.rate * 100) / 100 : null;
  return o.qty !== null ? Math.round(o.qty * o.rate * 100) / 100 : null;
}

/** "Loaded for the month": the loaded T05 vouchers span the month (from ≤ month end, to ≥ month start). */
export function t05Coverage(month: string, cov: { from: string | null; to: string | null }): { loaded: boolean; part: boolean; note: string } {
  const start = `${month}-01`;
  const end = monthEnd(month);
  if (!cov.from || !cov.to) return { loaded: false, part: false, note: `${T05_NOT_LOADED} (no purchase voucher loaded yet)` };
  if (cov.to < start) return { loaded: false, part: false, note: `${T05_NOT_LOADED} for this month – vouchers loaded up to ${dmy(cov.to)}` };
  if (cov.from > end) return { loaded: false, part: false, note: `${T05_NOT_LOADED} for this month – vouchers loaded from ${dmy(cov.from)}` };
  if (cov.to < end) return { loaded: true, part: true, note: `Tally T05 loaded up to ${dmy(cov.to)} (part month)` };
  return { loaded: true, part: false, note: `Tally T05 loaded (${dmy(cov.from)} to ${dmy(cov.to)})` };
}
const dmy = (d: string | null | undefined) => (d ? `${d.slice(8, 10)}-${d.slice(5, 7)}-${d.slice(0, 4)}` : '–');

// ------------------------------------------------------------------ inputs
export interface MisTallyLine {
  id: string;
  guid: string;
  voucherNo: string | null;
  date: string;
  party: string | null;
  invoiceNo: string | null;
  orderRef: string | null;
  ledgerName: string | null;
  itemName: string | null;
  narration: string | null;
  qty: number | null;
  uom: string | null;
  amount: number | null;
  /** RM steel item (saved Tally item map first, then the name rule – rmItemTest). */
  rm: boolean;
  /** Saved in the item map as not steel. */
  notSteel?: boolean;
  href: string;
}

export interface MisReceiptPart {
  category: MisCategory;
  kg: number;
  /** ₹ at the PO / indent line rate; null = rate not set. */
  value: number | null;
}
/** An app receipt (RM GRN, bought-out receipt, cash buy) – booked in Tally or bill pending. */
export interface MisAppReceipt {
  kind: 'RM' | 'BO' | 'CASH';
  key: string;
  doc: string;
  date: string;
  supplier: string | null;
  invoiceNo: string | null;
  poRef: string | null;
  /** kg billed (RM: lots not rejected; BO: kg share of the line when known; cash: 0). */
  kg: number;
  /** Cash buy ₹ (matched on amount). */
  amountRs: number | null;
  parts: MisReceiptPart[];
  href: string;
  /** Steel-check gap doc (RM): a Fix that closed this gap line counts as explained (not bill pending). */
  gapDoc?: string | null;
}

export interface MisGrnLot {
  receiptKey: string;
  receiptNo: string;
  date: string;
  /** Indent the receipt was entered against – the client side is tracked by the indent no. only (rule 240). */
  indentNo: string | null;
  supplier: string | null;
  section: string;
  kg: number;
  decision: string;
  /** Line delivery date (else the indent's supplier promised date); null = no date. */
  due: string | null;
  href: string;
}

export interface MisPoLine {
  key: string;
  src: 'RM' | 'BO';
  /** No order / client PO no. on the Purchase screens (rule 240) – the indent no. only (null = bought-out, no indent). */
  indentNo: string | null;
  tallyPo: string | null;
  vendor: string | null;
  poDate: string | null;
  deliveryDate: string | null;
  item: string;
  /** RM ordered kg; BO kg when known. */
  kg: number | null;
  qty: number;
  qtyUnit: string;
  rate: number | null;
  rateUnit: string;
  value: number | null;
  status: string;
  href: string;
}

export interface MisPendingPo {
  tallyPo: string;
  vendor: string;
  poDate: string | null;
  deliveryDate: string | null;
  state: string;
  orderedKg: number;
  receivedKg: number;
  balanceKg: number;
  /** Balance at the PO rate (lines without a rate left out, counted in noRateLines). */
  balanceValue: number;
  noRateLines: number;
  lines: number;
}

export interface MisCashBuy {
  key: string;
  buyNo: string;
  kind: string;
  date: string;
  vendor: string | null;
  items: string;
  amount: number;
  status: string;
}

export interface MonthlyMisInput {
  month: string;
  today: string;
  tally: { coverage: { from: string | null; to: string | null }; lastLoadAt: string | null; lines: MisTallyLine[] };
  /** App receipts in the matching window (the month ± the wait days); only the month's ones are reported. */
  receipts: MisAppReceipt[];
  grnLots: MisGrnLot[];
  poLines: MisPoLine[];
  pending: { asOf: string; rows: MisPendingPo[] };
  cash: MisCashBuy[];
  partyOf: (name: string | null) => string | null;
  isRm: (name: string | null | undefined) => boolean;
  matchDays: number;
  qtyTolPct: number;
  lateDays: number;
  /** Steel stock-from date (acc_settings STEEL_STOCK_FROM): older unmatched RM receipts are "before app", not added. */
  stockFrom: string | null;
  /** Steel-check gap lines closed by a Fix (steelLineKey). */
  closedKeys?: Set<string>;
}

// ------------------------------------------------------------------ outputs
export interface MisRow {
  key: string;
  label: string;
  group?: MisGroup;
  vouchers: number;
  /** Booked in Tally (null = T05 not loaded). */
  bookedValue: number | null;
  bookedKg: number | null;
  pendingItems: number;
  pendingValue: number;
  pendingKg: number;
  /** kg of bill-pending receipts without a rate (in MT, not in ₹). */
  pendingNoRateKg: number;
  pendingNoRateItems: number;
  /** Booked + bill pending (null = T05 not loaded). */
  totalValue: number | null;
  totalKg: number | null;
  /** Suppliers folded into an "Other suppliers" row. */
  others?: number;
}

export interface MisBookedLine {
  id: string;
  voucherNo: string | null;
  date: string;
  party: string | null;
  supplierKey: string;
  supplier: string;
  invoiceNo: string | null;
  item: string;
  categoryKey: string;
  qty: number | null;
  uom: string | null;
  kg: number | null;
  amount: number;
  href: string;
}

export interface MisPendingItem {
  key: string;
  kind: 'RM' | 'BO' | 'CASH';
  doc: string;
  date: string;
  days: number;
  supplier: string;
  supplierKey: string;
  invoiceNo: string | null;
  kg: number;
  value: number | null;
  noRateKg: number;
  categoryKeys: string[];
  href: string;
}

export interface MonthlyMis {
  month: string;
  today: string;
  tally: { loaded: boolean; part: boolean; note: string; to: string | null; lastLoadAt: string | null; source: string };
  purchases: {
    booked: { vouchers: number; lines: number; value: number; kg: number; steelKg: number; noQtyLines: number } | null;
    pending: { items: number; rm: number; bo: number; cash: number; kg: number; value: number; noRateItems: number; noRateKg: number; oldestDays: number | null; text: string | null };
    total: { value: number | null; kg: number | null };
    bySupplier: MisRow[];
    byCategory: MisRow[];
    lines: MisBookedLine[];
    pendingItems: MisPendingItem[];
    /** Unmatched RM receipts dated before the steel stock-from date: before the app, for information only. */
    beforeApp: { count: number; kg: number };
    /** Unmatched receipts closed by a Fix on the steel check (explained), not added. */
    explained: number;
  };
  pos: {
    lines: number;
    pos: number;
    rmLines: number;
    rmKg: number;
    rmValue: number;
    rmNoRateLines: number;
    rmNoRateKg: number;
    boLines: number;
    boValue: number;
    boNoRateLines: number;
    bySupplier: { key: string; vendor: string; pos: number; lines: number; kg: number; value: number; noRateLines: number }[];
    rows: (MisPoLine & { supplierKey: string })[];
  };
  grn: {
    receipts: number;
    lots: number;
    kg: number;
    timedLots: number;
    onTimeLots: number;
    onTimePct: number | null;
    decisions: { decision: string; label: string; lots: number; kg: number; pct: number }[];
    bySupplier: { key: string; supplier: string; receipts: number; lots: number; kg: number; onTimePct: number | null; rejectedLots: number; billPending: number }[];
    rows: { key: string; receiptNo: string; date: string; supplier: string; indentNo: string | null; lots: number; kg: number; onTimeLots: number; timedLots: number; decisions: string[]; booked: { voucherNo: string | null; href: string; how: string } | null; billPending: boolean; href: string }[];
  };
  open: { asOf: string; pos: number; overdue: number; kg: number; balanceValue: number; noRateLines: number; rows: MisPendingPo[] };
  cash: {
    emergency: { count: number; amount: number };
    smallCash: { count: number; amount: number };
    billPending: number;
    rows: (MisCashBuy & { booked: { voucherNo: string | null; href: string } | null; billPending: boolean })[];
  };
}

export const DECISION_LABEL: Record<string, string> = {
  ACCEPTED: 'Accepted',
  ACCEPTED_REPLANNED: 'Accepted – re-planned',
  DEBIT_NOTE: 'Debit note',
  REJECTED: 'Rejected',
  VENDOR_HOLD: 'Vendor hold',
  PENDING: 'Pending decision',
};
const HOW_LABEL: Record<string, string> = { INVOICE: 'same invoice no.', PARTY_KG: 'same supplier + kg + date', PO_REF: 'same supplier + our PO no.', AMOUNT: 'same supplier + amount + date' };

// ------------------------------------------------------------------ the MIS
export function monthlyPurchaseMis(i: MonthlyMisInput): MonthlyMis {
  const { month, today } = i;
  const cov = t05Coverage(month, i.tally.coverage);
  const display = (name: string | null) => (name ? (i.partyOf(name) ?? name).trim() : '') || 'Supplier not given';

  // ---- booked / bill pending: the one received-not-booked matching (steel check / Accounts daily mail)
  const tp = (l: MisTallyLine): TallyPurchase => ({ key: l.id, voucherNo: l.voucherNo, date: l.date, party: l.party, invoiceNo: l.invoiceNo, kg: kgOfQty(l.qty, l.uom) ?? 0, amount: l.amount ?? 0, href: l.href, orderRef: l.orderRef });
  const fr = new Map<FactoryReceipt, MisAppReceipt>();
  const toFr = (r: MisAppReceipt, n: number): FactoryReceipt => {
    const f: FactoryReceipt = { id: n, receiptNo: r.doc, date: r.date, supplier: r.supplier, invoiceNo: r.invoiceNo, kg: r.kg, rate: null, href: r.href, poRef: r.poRef, amountRs: r.amountRs };
    fr.set(f, r);
    return f;
  };
  const rmFr = i.receipts.filter((r) => r.kind === 'RM').map(toFr);
  const otherFr = i.receipts.filter((r) => r.kind !== 'RM').map((r, n) => toFr(r, 100000 + n));
  // RM receipts: against the same Tally lines as the steel check (steel items / steel names / bill no. on a receipt).
  const steelLines = i.tally.lines.filter((l) => steelMatchCandidate({ itemName: l.itemName, ledgerName: l.ledgerName, invoiceNo: l.invoiceNo, party: l.party }, rmFr, i.isRm, i.partyOf));
  const m1 = matchReceipts(rmFr, steelLines.map(tp), i.partyOf, i.matchDays, i.qtyTolPct);
  const usedIds = new Set(m1.pairs.flatMap((p) => p.p.map((x) => x.key)));
  // Bought-out receipts and cash buys: against the Tally lines left over.
  const m2 = matchReceipts(otherFr, i.tally.lines.filter((l) => !usedIds.has(l.id)).map(tp), i.partyOf, i.matchDays, i.qtyTolPct);
  const bookedBy = new Map<string, { voucherNo: string | null; href: string; how: string }>();
  for (const pr of [...m1.pairs, ...m2.pairs]) {
    const r = fr.get(pr.r);
    if (r) bookedBy.set(r.key, { voucherNo: pr.p[0]?.voucherNo ?? null, href: pr.p[0]?.href ?? '', how: HOW_LABEL[pr.how] ?? pr.how });
  }

  const monthReceipts = i.receipts.filter((r) => inMonth(r.date, month));
  const pendingItems: MisPendingItem[] = [];
  const beforeApp = { count: 0, kg: 0 };
  let explained = 0;
  for (const r of monthReceipts) {
    if (bookedBy.has(r.key)) continue;
    if (r.kind === 'RM' && r.gapDoc && i.closedKeys?.has(steelLineKey({ kind: 'PURCHASE_NOT_IN_TALLY', doc: r.gapDoc }))) {
      explained++;
      continue;
    }
    if (r.kind === 'RM' && i.stockFrom && r.date < i.stockFrom) {
      beforeApp.count++;
      beforeApp.kg += r.kg;
      continue;
    }
    const supplier = display(r.supplier);
    const rated = r.parts.filter((p) => p.value !== null);
    pendingItems.push({
      key: r.key,
      kind: r.kind,
      doc: r.doc,
      date: r.date,
      days: Math.max(0, days(today, r.date)),
      supplier,
      supplierKey: supplierKey(supplier),
      invoiceNo: r.invoiceNo,
      kg: r1(r.kg),
      value: rated.length ? Math.round(rated.reduce((t, p) => t + (p.value ?? 0), 0)) : null,
      noRateKg: r1(r.parts.filter((p) => p.value === null).reduce((t, p) => t + p.kg, 0)),
      categoryKeys: [...new Set(r.parts.map((p) => p.category.key))],
      href: r.href,
    });
  }
  pendingItems.sort((a, b) => a.date.localeCompare(b.date) || a.doc.localeCompare(b.doc));
  const pendingByKey = new Map(pendingItems.map((p) => [p.key, p]));
  const pendingParts = monthReceipts.filter((r) => pendingByKey.has(r.key)).flatMap((r) => r.parts.map((p) => ({ r, p })));

  // ---- booked Tally lines of the month
  const cats = new Map<string, MisCategory>();
  const register = (c: MisCategory) => {
    cats.set(c.key, c);
    return c.key;
  };
  const lines: MisBookedLine[] = cov.loaded
    ? i.tally.lines
        .filter((l) => inMonth(l.date, month))
        .map((l) => {
          const supplier = display(l.party);
          return {
            id: l.id,
            voucherNo: l.voucherNo,
            date: l.date,
            party: l.party,
            supplierKey: supplierKey(supplier),
            supplier,
            invoiceNo: l.invoiceNo,
            item: l.itemName ?? l.ledgerName ?? '–',
            categoryKey: register(tallyLineCategory(l)),
            qty: l.qty,
            uom: l.uom,
            kg: kgOfQty(l.qty, l.uom),
            amount: l.amount ?? 0,
            href: l.href,
          };
        })
        .sort((a, b) => a.date.localeCompare(b.date) || String(a.voucherNo).localeCompare(String(b.voucherNo)))
    : [];
  const guids = new Map(i.tally.lines.map((l) => [l.id, l.guid]));

  const booked = cov.loaded
    ? {
        vouchers: new Set(lines.map((l) => guids.get(l.id))).size,
        lines: lines.length,
        value: r0(lines.reduce((t, l) => t + l.amount, 0)),
        kg: r1(lines.reduce((t, l) => t + (l.kg ?? 0), 0)),
        steelKg: r1(lines.filter((l) => l.categoryKey.startsWith('STEEL:')).reduce((t, l) => t + (l.kg ?? 0), 0)),
        noQtyLines: lines.filter((l) => l.kg === null).length,
      }
    : null;
  const oldest = pendingItems.length ? Math.max(...pendingItems.map((p) => p.days)) : null;
  const pend = {
    items: pendingItems.length,
    rm: pendingItems.filter((p) => p.kind === 'RM').length,
    bo: pendingItems.filter((p) => p.kind === 'BO').length,
    cash: pendingItems.filter((p) => p.kind === 'CASH').length,
    kg: r1(pendingItems.reduce((t, p) => t + p.kg, 0)),
    value: r0(pendingItems.reduce((t, p) => t + (p.value ?? 0), 0)),
    noRateItems: pendingItems.filter((p) => p.noRateKg > 0 || (p.value === null && p.kind !== 'CASH')).length,
    noRateKg: r1(pendingItems.reduce((t, p) => t + p.noRateKg, 0)),
    oldestDays: oldest,
    text: null as string | null,
  };
  if (pend.items) {
    const parts = [pend.rm && `${pend.rm} RM receipt${pend.rm > 1 ? 's' : ''}`, pend.bo && `${pend.bo} bought-out receipt${pend.bo > 1 ? 's' : ''}`, pend.cash && `${pend.cash} cash buy${pend.cash > 1 ? 's' : ''}`].filter(Boolean).join(', ');
    pend.text = `incl. ${(pend.kg / 1000).toFixed(2)} MT / Rs ${pend.value.toLocaleString('en-IN')} bill pending (${parts}, oldest ${oldest} day${oldest === 1 ? '' : 's'})${pend.noRateKg > 0 ? ` – ${(pend.noRateKg / 1000).toFixed(2)} MT rate not set: counted in MT, not in Rs` : ''}${cov.loaded ? '' : ` – ${T05_NOT_LOADED}`}`;
  }

  // ---- rows: by supplier and by category (booked + bill pending)
  const blank = (key: string, label: string, group?: MisGroup): MisRow => ({ key, label, group, vouchers: 0, bookedValue: cov.loaded ? 0 : null, bookedKg: cov.loaded ? 0 : null, pendingItems: 0, pendingValue: 0, pendingKg: 0, pendingNoRateKg: 0, pendingNoRateItems: 0, totalValue: null, totalKg: null });
  const fill = (rows: Map<string, MisRow & { _g: Set<string>; _p: Set<string> }>, key: string, label: string, group?: MisGroup) => {
    let r = rows.get(key);
    if (!r) rows.set(key, (r = { ...blank(key, label, group), _g: new Set(), _p: new Set() }));
    return r;
  };
  const sup = new Map<string, MisRow & { _g: Set<string>; _p: Set<string> }>();
  const cat = new Map<string, MisRow & { _g: Set<string>; _p: Set<string> }>();
  for (const l of lines) {
    for (const [rows, key, label, group] of [
      [sup, l.supplierKey, l.supplier, undefined],
      [cat, l.categoryKey, cats.get(l.categoryKey)?.label ?? l.categoryKey, cats.get(l.categoryKey)?.group],
    ] as const) {
      const r = fill(rows, key, label, group);
      r._g.add(guids.get(l.id) ?? l.id);
      r.bookedValue = (r.bookedValue ?? 0) + l.amount;
      r.bookedKg = (r.bookedKg ?? 0) + (l.kg ?? 0);
    }
  }
  for (const p of pendingItems) {
    const r = fill(sup, p.supplierKey, p.supplier);
    r._p.add(p.key);
    r.pendingValue += p.value ?? 0;
    r.pendingKg += p.kg;
    r.pendingNoRateKg += p.noRateKg;
    if (p.noRateKg > 0 || (p.value === null && p.kind !== 'CASH')) r.pendingNoRateItems++;
  }
  for (const { r: rec, p } of pendingParts) {
    const r = fill(cat, p.category.key, p.category.label, p.category.group);
    r._p.add(rec.key);
    r.pendingValue += p.value ?? 0;
    r.pendingKg += p.kg;
    if (p.value === null) {
      r.pendingNoRateKg += p.kg;
      r.pendingNoRateItems++;
    }
  }
  const done = (r: MisRow & { _g: Set<string>; _p: Set<string> }): MisRow => {
    const { _g, _p, ...x } = r;
    const bookedValue = x.bookedValue === null ? null : r0(x.bookedValue);
    const bookedKg = x.bookedKg === null ? null : r1(x.bookedKg);
    return { ...x, vouchers: _g.size, pendingItems: _p.size, bookedValue, bookedKg, pendingValue: r0(x.pendingValue), pendingKg: r1(x.pendingKg), pendingNoRateKg: r1(x.pendingNoRateKg), totalValue: bookedValue === null ? null : r0(bookedValue + x.pendingValue), totalKg: bookedKg === null ? null : r1(bookedKg + x.pendingKg) };
  };
  const order = (a: MisRow, b: MisRow) => (b.totalValue ?? b.pendingValue) - (a.totalValue ?? a.pendingValue) || (b.totalKg ?? b.pendingKg) - (a.totalKg ?? a.pendingKg) || a.label.localeCompare(b.label);
  const supAll = [...sup.values()].map(done).sort(order);
  const top = supAll.slice(0, 10);
  const rest = supAll.slice(10);
  if (rest.length) {
    const o = rest.reduce<MisRow>(
      (a, r) => ({
        ...a,
        vouchers: a.vouchers + r.vouchers,
        bookedValue: a.bookedValue === null || r.bookedValue === null ? a.bookedValue : a.bookedValue + r.bookedValue,
        bookedKg: a.bookedKg === null || r.bookedKg === null ? a.bookedKg : r1(a.bookedKg + r.bookedKg),
        pendingItems: a.pendingItems + r.pendingItems,
        pendingValue: a.pendingValue + r.pendingValue,
        pendingKg: r1(a.pendingKg + r.pendingKg),
        pendingNoRateKg: r1(a.pendingNoRateKg + r.pendingNoRateKg),
        pendingNoRateItems: a.pendingNoRateItems + r.pendingNoRateItems,
      }),
      { ...blank('OTHERS', `Other suppliers (${rest.length})`), others: rest.length },
    );
    top.push({ ...o, totalValue: o.bookedValue === null ? null : o.bookedValue + o.pendingValue, totalKg: o.bookedKg === null ? null : r1(o.bookedKg + o.pendingKg) });
  }

  // ---- POs placed in the month (app indent lines with a Tally PO no., mail POs included)
  const placed = i.poLines.filter((l) => inMonth(l.poDate, month) && l.status !== 'CANCELLED').sort((a, b) => String(a.poDate).localeCompare(String(b.poDate)) || a.key.localeCompare(b.key));
  const rmL = placed.filter((l) => l.src === 'RM');
  const boL = placed.filter((l) => l.src === 'BO');
  const posBy = new Map<string, { key: string; vendor: string; pos: Set<string>; lines: number; kg: number; value: number; noRateLines: number }>();
  for (const l of placed) {
    const vendor = display(l.vendor);
    const k = supplierKey(vendor);
    const c = posBy.get(k) ?? { key: k, vendor, pos: new Set<string>(), lines: 0, kg: 0, value: 0, noRateLines: 0 };
    c.pos.add(l.tallyPo ?? l.key);
    c.lines++;
    c.kg += l.src === 'RM' ? (l.kg ?? 0) : 0;
    c.value += l.value ?? 0;
    if (l.value === null) c.noRateLines++;
    posBy.set(k, c);
  }
  const pos = {
    lines: placed.length,
    pos: new Set(placed.map((l) => `${l.tallyPo ?? l.key}|${supplierKey(display(l.vendor))}`)).size,
    rmLines: rmL.length,
    rmKg: r1(rmL.reduce((t, l) => t + (l.kg ?? 0), 0)),
    rmValue: r0(rmL.reduce((t, l) => t + (l.value ?? 0), 0)),
    rmNoRateLines: rmL.filter((l) => l.value === null).length,
    rmNoRateKg: r1(rmL.filter((l) => l.value === null).reduce((t, l) => t + (l.kg ?? 0), 0)),
    boLines: boL.length,
    boValue: r0(boL.reduce((t, l) => t + (l.value ?? 0), 0)),
    boNoRateLines: boL.filter((l) => l.value === null).length,
    bySupplier: [...posBy.values()].map((c) => ({ key: c.key, vendor: c.vendor, pos: c.pos.size, lines: c.lines, kg: r1(c.kg), value: r0(c.value), noRateLines: c.noRateLines })).sort((a, b) => b.value - a.value || b.kg - a.kg),
    rows: placed.map((l) => ({ ...l, supplierKey: supplierKey(display(l.vendor)) })),
  };

  // ---- RM received in the month (GRN lots)
  const lots = i.grnLots.filter((l) => inMonth(l.date, month));
  const due = (l: MisGrnLot) => (l.due ? Date.parse(l.date) <= Date.parse(l.due) + i.lateDays * 86_400_000 : null);
  const timed = lots.filter((l) => l.due);
  const onTime = timed.filter((l) => due(l));
  const decisions = [...new Set(lots.map((l) => l.decision))]
    .map((d) => {
      const ls = lots.filter((l) => l.decision === d);
      return { decision: d, label: DECISION_LABEL[d] ?? d, lots: ls.length, kg: r1(ls.reduce((t, l) => t + l.kg, 0)), pct: lots.length ? r1((ls.length / lots.length) * 100) : 0 };
    })
    .sort((a, b) => b.lots - a.lots);
  const recRows = new Map<string, MonthlyMis['grn']['rows'][number]>();
  for (const l of lots) {
    const supplier = display(l.supplier);
    const r = recRows.get(l.receiptKey) ?? { key: l.receiptKey, receiptNo: l.receiptNo, date: l.date, supplier, indentNo: l.indentNo, lots: 0, kg: 0, onTimeLots: 0, timedLots: 0, decisions: [], booked: bookedBy.get(l.receiptKey) ?? null, billPending: pendingByKey.has(l.receiptKey), href: l.href };
    r.lots++;
    r.kg = r1(r.kg + l.kg);
    if (l.due) {
      r.timedLots++;
      if (due(l)) r.onTimeLots++;
    }
    if (!r.decisions.includes(l.decision)) r.decisions.push(l.decision);
    recRows.set(l.receiptKey, r);
  }
  const grnRows = [...recRows.values()].sort((a, b) => a.date.localeCompare(b.date) || a.receiptNo.localeCompare(b.receiptNo));
  const grnBy = new Map<string, MonthlyMis['grn']['bySupplier'][number] & { _t: number; _o: number }>();
  for (const r of grnRows) {
    const k = supplierKey(r.supplier);
    const c = grnBy.get(k) ?? { key: k, supplier: r.supplier, receipts: 0, lots: 0, kg: 0, onTimePct: null, rejectedLots: 0, billPending: 0, _t: 0, _o: 0 };
    c.receipts++;
    c.lots += r.lots;
    c.kg = r1(c.kg + r.kg);
    c._t += r.timedLots;
    c._o += r.onTimeLots;
    if (r.billPending) c.billPending++;
    grnBy.set(k, c);
  }
  for (const l of lots) if (l.decision === 'REJECTED') {
    const c = grnBy.get(supplierKey(display(l.supplier)));
    if (c) c.rejectedLots++;
  }
  const grn = {
    receipts: grnRows.length,
    lots: lots.length,
    kg: r1(lots.reduce((t, l) => t + l.kg, 0)),
    timedLots: timed.length,
    onTimeLots: onTime.length,
    onTimePct: timed.length ? r0((onTime.length / timed.length) * 100) : null,
    decisions,
    bySupplier: [...grnBy.values()].map(({ _t, _o, ...c }) => ({ ...c, onTimePct: _t ? r0((_o / _t) * 100) : null })).sort((a, b) => b.kg - a.kg),
    rows: grnRows,
  };

  // ---- POs pending (same list as Purchase orders › Pending as on date)
  const open = {
    asOf: i.pending.asOf,
    pos: i.pending.rows.length,
    overdue: i.pending.rows.filter((r) => r.state === 'OVERDUE').length,
    kg: r1(i.pending.rows.reduce((t, r) => t + r.balanceKg, 0)),
    balanceValue: r0(i.pending.rows.reduce((t, r) => t + r.balanceValue, 0)),
    noRateLines: i.pending.rows.reduce((t, r) => t + r.noRateLines, 0),
    rows: i.pending.rows,
  };

  // ---- emergency / small cash buys (rejected ones are not purchases)
  const cm = i.cash.filter((c) => inMonth(c.date, month) && c.status !== 'REJECTED');
  const sum = (k: string) => ({ count: cm.filter((c) => c.kind === k).length, amount: r0(cm.filter((c) => c.kind === k).reduce((s, c) => s + c.amount, 0)) });
  const cashRows = cm.map((c) => ({ ...c, booked: bookedBy.get(c.key) ?? null, billPending: pendingByKey.has(c.key) }));

  return {
    month,
    today,
    tally: { loaded: cov.loaded, part: cov.part, note: cov.note, to: i.tally.coverage.to, lastLoadAt: i.tally.lastLoadAt, source: 'Tally T05 purchase vouchers (tl_purchase)' },
    purchases: {
      booked,
      pending: pend,
      total: { value: booked ? booked.value + pend.value : null, kg: booked ? r1(booked.kg + pend.kg) : null },
      bySupplier: top,
      byCategory: [...cat.values()].map(done).sort(order),
      lines,
      pendingItems,
      beforeApp: { count: beforeApp.count, kg: r1(beforeApp.kg) },
      explained,
    },
    pos,
    grn,
    open,
    cash: { emergency: sum('EMERGENCY'), smallCash: sum('SMALL_CASH'), billPending: cashRows.filter((c) => c.billPending).length, rows: cashRows },
  };
}

/** Balance value of open PO lines at their PO rate (RM Rs/kg × balance kg; BO Rs/unit × balance qty) + lines without a rate. */
export function poBalanceValue(lines: { src: 'RM' | 'BO'; balance: number; rate: number | null; rateUnit: string; kg: number | null; qty: number }[]): { value: number; noRateLines: number } {
  let value = 0;
  let noRate = 0;
  for (const l of lines) {
    if (!(l.balance > 0)) continue;
    const v = l.src === 'RM' ? lineValue({ kg: l.balance, qty: null, rate: l.rate, rateUnit: 'KG' }) : lineValue({ kg: l.qty > 0 && l.kg !== null ? (l.kg * l.balance) / l.qty : null, qty: l.balance, rate: l.rate, rateUnit: l.rateUnit });
    if (v === null) noRate++;
    else value += v;
  }
  return { value: Math.round(value), noRateLines: noRate };
}

