// Live cost progress, interest and net profit of one PO (GM Puja Agarwal, 28-11-2026). Pure
// functions (no I/O): the server loader (src/modules/poIntake/server/poProgress.ts) reads the
// entries and the Costing Master, this file does the arithmetic so every figure can be tested.
//
// COST TO DATE (each cost item carries Rs, kg, date, source reference and the rate used):
//   RM (receipts)   accepted lots (ACCEPTED / ACCEPTED_REPLANNED / DEBIT_NOTE) x Costing Master RM
//                   rate in force on the receipt date (size row, else family row) - debit amount.
//                   No GRN rate is stored, so the master rate is the book rate - except where the
//                   indent line of the section carries an ordered rate ("Ordered to", Puja 28-11):
//                   then that rate (e.g. Aanchal Rs 49.80/kg) on the weighment-slip weight.
//   RM (stock)      store bars pulled for the order (STOCK jobs) x the RM rate on the booking date.
//   Fabrication     kg cut (production entries) x fabrication Rs/kg of the order's applied costing,
//                   else the FAB_RATE of FAB_FALLBACK_CAT.
//   Galvanising     black kg sent (galv challans OUT) x (labour + zinc pick-up % x zinc rate +
//                   GI transport) - the same factors as the costing engine (calc.ts).
//   Freight, inspection + packing, bought-out / N&B: no actual entry exists in the app, so they are
//                   STANDARD costs: Costing Master rate x dispatched kg (bought-out: the costing's
//                   purchase value pro rata to the dispatched share).
// ESTIMATE TO COMPLETE: balance (planned - done) x the Costing Master as on today.
// INTEREST: each cost item from its payment date (date incurred + supplier credit days) to the
//   expected collection (last dispatch when fully dispatched, else the later of delivery due and
//   today, + client payment terms) at INTEREST_PCT per 30 days. ETC items are taken as paid today.
// NET PROFIT: revenue - projected cost - projected interest. Net % is on the cost base (net /
//   (cost + interest)), the same basis as the quoted VA %, so the two are compared directly.

import { familyOf, pickRate, type RateKind, type RateRow } from './calc';

/** Supplier credit days on raw material (payment date = receipt date + this). */
export const RM_CREDIT_DAYS = 10;
/** Every other cost is taken as paid on the day it is incurred. */
export const OTHER_CREDIT_DAYS = 0;
/** Used when the Costing Master has no MIN_VA_PCT. */
export const DEFAULT_MIN_VA_PCT = 8;
/** Used (and flagged) when the Costing Master has no INTEREST_PCT. */
export const DEFAULT_INTEREST_PCT = 1;
/** Fabrication category used when the order has no applied costing. */
export const FAB_FALLBACK_CAT = 'CH_ANG';
/** Receipt-lot decisions that count as material received for the order. */
export const ACCEPTED_DECISIONS = ['ACCEPTED', 'ACCEPTED_REPLANNED', 'DEBIT_NOTE'] as const;
/** Dispatched share at or above which the order counts as fully dispatched. */
export const FULL_DISPATCH_SHARE = 0.98;

export const COST_CATEGORIES = ['RM', 'RM_STOCK', 'FAB', 'JOB_WORK', 'GALV', 'ZINC', 'FREIGHT', 'INSP_PACK', 'BOUGHT_OUT', 'REWORK'] as const;
export type CostCategory = (typeof COST_CATEGORIES)[number];
export const COST_LABELS: Record<CostCategory, string> = {
  RM: 'Raw material (received)',
  RM_STOCK: 'Raw material (store stock)',
  FAB: 'Fabrication labour (contractor / master rate)',
  JOB_WORK: 'Job work (outside, e.g. threading)',
  ZINC: 'Zinc (pick-up x zinc rate)',
  GALV: 'Galvanising',
  FREIGHT: 'Freight out',
  INSP_PACK: 'Inspection + packing',
  BOUGHT_OUT: 'Bought-out / N&B',
  REWORK: 'Rework (job work, transport)',
};

/** ACTUAL = quantity and value from an entry; STANDARD = actual quantity x master rate (no actual cost entry); ETC = estimate to complete. */
export type CostBasis = 'ACTUAL' | 'STANDARD' | 'ETC';

export interface RateRef {
  kind: string;
  subject: string;
  value: number;
  unit: string;
  effectiveFrom: string;
}

export interface CostItem {
  category: CostCategory;
  basis: CostBasis;
  /** yyyy-mm-dd the cost was incurred (ETC: today). */
  date: string;
  kg: number;
  /** Rs (net of any debit note). */
  amount: number;
  /** Rs/kg actually applied. */
  ratePerKg: number;
  /** Receipt no / booking id / challan no / dispatch ref / "ETC". */
  ref: string;
  rates: RateRef[];
  note: string | null;
  /** Payment date (date + credit days). */
  payDate: string;
  interestToDate: number;
  interestProjected: number;
  /** FAB items: who did the work (INHOUSE = no contractor labour in finance); absent / null = not stated. */
  labourBy?: string | null;
}

export interface ReceiptLotIn {
  lotId: number;
  receiptNo: string;
  date: string;
  sectionKey: string;
  decision: string;
  wtKg: number | null;
  measuredLengthMm: number;
  nos: number;
  debitAmount: number | null;
  /** Rs/kg on the supplier's invoice (actual rate) – used before the ordered / master rate (user 05-12-2026). */
  invoiceRate?: number | null;
}

export interface StockPullIn {
  bookingId: number;
  jobNo: string;
  date: string;
  sectionKey: string;
  barLengthMm: number;
  barsPulled: number;
}

export interface QtyEntryIn {
  ref: string;
  date: string;
  kg: number;
  /** Production entries: INHOUSE | CONTRACTOR | null (not stated). */
  labourBy?: string | null;
}

export interface InvoiceIn {
  invoiceNo: string;
  date: string;
  /** Taxable value (before GST). */
  amount: number;
  wtKg: number | null;
}

export interface PoLineIn {
  id: number;
  lineNo: number;
  description: string;
  unit: string | null;
  qty: number | null;
  rate: number | null;
  value: number | null;
  /** VA % of the applied costing of the line's quoted item. */
  quotedVaPct: number | null;
}

export interface PoProgressInput {
  /** yyyy-mm-dd: today. */
  asOf: string;
  rates: RateRow[];
  galvanised: boolean;
  destState: string | null;
  /** Planned black kg by section (current BOM); empty = no BOM. */
  planned: { sectionKey: string; kg: number }[];
  /** Planned black kg when there is no BOM (quoted MT). */
  plannedFallbackKg: number;
  /** section key -> kg/m (GTP section master). */
  sectionKgm: Record<string, number>;
  receipts: ReceiptLotIn[];
  /** Ordered Rs/kg per section from the indent's "Ordered to" lines; preferred over the master RM rate. */
  orderedRm?: Record<string, { rate: number; ref: string }>;
  stockPulls: StockPullIn[];
  /** Pieces cut x BOM unit weight. */
  produced: QtyEntryIn[];
  /** Galv challans OUT: black kg sent. */
  galvOut: QtyEntryIn[];
  /** Galv challans IN: galvanised kg received. */
  galvIn: QtyEntryIn[];
  dispatches: QtyEntryIn[];
  invoices: InvoiceIn[];
  /** Fabrication Rs/kg black from the order's applied costing; null = use FAB_RATE fallback. */
  fabPerKg: { value: number; ref: string } | null;
  /** Bought-out + N&B purchase value per kg of structure black weight, from the applied costing. */
  boPerKg: { value: number; ref: string } | null;
  /** Order-level quoted VA % (value-weighted over the applied costings). */
  quotedVaPct: number | null;
  poLines: PoLineIn[];
  /** PO value when the order has no PO lines (order lines / contract value). */
  fallbackPoValue: number | null;
  deliveryDue: string | null;
  paymentTermsDays: number;
  /** Rework orders of this PO (Puja 30-11): job work, transport both ways – actual cost booked against this PO. */
  reworkCosts?: ReworkCostIn[];
  /** Outside job work sent (OUT challans) with the contract amount; null amount = no rate contract. */
  jobWork?: { ref: string; date: string; kg: number; amount: number | null; note: string | null }[];
}

export interface ReworkCostIn {
  /** e.g. "Rework RW-UA25Y-00013-1: job work". */
  ref: string;
  date: string;
  amount: number;
  note: string | null;
}

export interface Projection {
  revenue: number;
  costToDate: number;
  etc: number;
  projectedCost: number;
  interestToDate: number;
  projectedInterest: number;
  net: number;
  /** Net / (projected cost + projected interest) x 100: same basis as VA %. */
  netPct: number | null;
  /** Net / revenue x 100 (for reference). */
  netOnRevenuePct: number | null;
  netPerKg: number | null;
  costToDatePerKg: number | null;
  quotedVaPct: number | null;
  /** Net % - quoted VA %, percentage points. */
  variancePct: number | null;
  loss: boolean;
  belowMinVa: boolean;
}

export interface LineProjection extends Projection {
  id: number;
  lineNo: number;
  description: string;
  unit: string | null;
  qty: number | null;
  rate: number | null;
  poValue: number;
  /** Share of the order cost carried by this line (by PO value). */
  share: number;
  kg: number;
}

export interface PoProgressResult {
  asOf: string;
  total: Projection & { poValue: number; billed: number; kg: number };
  lines: LineProjection[];
  byCategory: { category: CostCategory; label: string; toDate: number; etc: number; interestToDate: number; interestProjected: number }[];
  items: CostItem[];
  progress: {
    plannedBlackKg: number;
    plannedDispatchKg: number;
    costPct: number;
    producedKg: number;
    producedPct: number;
    galvanisedKg: number;
    galvanisedPct: number;
    dispatchedKg: number;
    dispatchedPct: number;
  };
  collection: { date: string; basis: string; termsDays: number };
  interestPct: { value: number; effectiveFrom: string | null };
  minVaPct: number;
  ratesUsed: RateRef[];
  notes: string[];
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const sum = <T>(xs: T[], f: (x: T) => number) => xs.reduce((a, x) => a + f(x), 0);

export const addDays = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
export const dayDiff = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
const maxDate = (a: string, b: string) => (a > b ? a : b);
const minDate = (a: string, b: string) => (a < b ? a : b);

const ref = (r: RateRow): RateRef => ({ kind: r.kind, subject: r.subject, value: r.value, unit: r.unit, effectiveFrom: r.effectiveFrom });

/** Weight of a receipt lot: weighed kg, else measured length x nos x kg/m. */
export function lotKg(lot: Pick<ReceiptLotIn, 'wtKg' | 'measuredLengthMm' | 'nos' | 'sectionKey'>, sectionKgm: Record<string, number>): number {
  if (lot.wtKg !== null && lot.wtKg > 0) return lot.wtKg;
  const k = sectionKgm[lot.sectionKey] ?? 0;
  return (lot.measuredLengthMm / 1000) * lot.nos * k;
}

/** Ordered rate of the section (indent "Ordered to"), as a rate reference; null when none. */
export function orderedRateRef(input: Pick<PoProgressInput, 'orderedRm'>, sectionKey: string, date: string): RateRef | null {
  const o = input.orderedRm?.[sectionKey];
  return o && o.rate > 0 ? { kind: 'ORDERED_RATE', subject: `${sectionKey} – ${o.ref}`, value: o.rate, unit: 'Rs/kg', effectiveFrom: date } : null;
}

/** RM rate in force on `date`: the section's own row, else its family row (calc.ts rule). */
export function rmRateOn(rates: RateRow[], sectionKey: string, date: string): RateRow | null {
  const own = pickRate(rates, 'RM_RATE', sectionKey, date, false);
  if (own) return own;
  const fam = familyOf(sectionKey);
  return fam ? pickRate(rates, 'RM_RATE', fam, date, false) : null;
}

/**
 * Galvanising cost per kg BLACK on `date` (calc.ts: labour + zinc % x zinc rate + transport; labour
 * on the galvanised kg when its unit is Rs/kg galv).
 */
export function galvPerKgBlack(rates: RateRow[], date: string): { value: number; rates: RateRef[]; missing: boolean } {
  const pick = (k: RateKind) => pickRate(rates, k, null, date);
  const labour = pick('GALV_RATE');
  const zincPct = pick('ZINC_PCT');
  const zincRate = pick('ZINC_RATE');
  const transport = pick('GALV_TRANSPORT');
  const zinc = (zincPct?.value ?? 0) / 100;
  const lab = labour ? labour.value * (labour.unit === 'Rs/kg galv' ? 1 + zinc : 1) : 0;
  const value = lab + zinc * (zincRate?.value ?? 0) + (transport?.value ?? 0);
  return { value, rates: [labour, zincPct, zincRate, transport].filter((x): x is RateRow => !!x).map(ref), missing: !labour || !zincPct || !zincRate };
}

/** Interest on `amount` paid on `payDate`, collected on `collect`, at `pctPer30` % per 30 days. */
export function interestOn(amount: number, payDate: string, collect: string, asOf: string, pctPer30: number): { toDate: number; projected: number } {
  const f = (amount * pctPer30) / 100 / 30;
  return {
    toDate: Math.max(0, dayDiff(payDate, minDate(asOf, collect))) * f,
    projected: Math.max(0, dayDiff(payDate, collect)) * f,
  };
}

/** Expected collection: last dispatch (fully dispatched) or the later of delivery due and today, + payment terms. */
export function expectedCollection(o: { lastDispatch: string | null; fullyDispatched: boolean; deliveryDue: string | null; asOf: string; termsDays: number }): { date: string; basis: string } {
  if (o.fullyDispatched && o.lastDispatch) return { date: addDays(o.lastDispatch, o.termsDays), basis: `last dispatch ${o.lastDispatch} + ${o.termsDays} days` };
  if (o.deliveryDue) {
    const d = maxDate(o.deliveryDue, o.asOf);
    return { date: addDays(d, o.termsDays), basis: `${d === o.deliveryDue ? `delivery due ${d}` : `today (delivery due ${o.deliveryDue} passed)`} + ${o.termsDays} days` };
  }
  return { date: addDays(o.asOf, o.termsDays), basis: `today (no delivery due date) + ${o.termsDays} days` };
}

/** Value of a PO line: qty x rate, else the line value. */
export const lineValue = (l: Pick<PoLineIn, 'qty' | 'rate' | 'value'>) => (l.qty !== null && l.rate !== null ? l.qty * l.rate : (l.value ?? 0));

const WT_UNIT = (u: string | null) => {
  const x = String(u ?? '').trim().toUpperCase().replace(/[.\s]/g, '');
  return /^(MT|MTS|TON|TONS|TONNE|TONNES)$/.test(x) ? 1000 : /^(KG|KGS)$/.test(x) ? 1 : null;
};

/** All PO lines priced per kg / MT (at least one line). */
export const isWeightBasis = (units: (string | null)[]) => units.length > 0 && units.every((u) => WT_UNIT(u) !== null);

function project(revenue: number, toDate: number, etc: number, iToDate: number, iProj: number, kg: number, quotedVaPct: number | null, minVa: number): Projection {
  const projectedCost = toDate + etc;
  const net = revenue - projectedCost - iProj;
  const base = projectedCost + iProj;
  const netPct = base > 0 ? (net / base) * 100 : null;
  return {
    revenue: r2(revenue),
    costToDate: r2(toDate),
    etc: r2(etc),
    projectedCost: r2(projectedCost),
    interestToDate: r2(iToDate),
    projectedInterest: r2(iProj),
    net: r2(net),
    netPct: netPct === null ? null : r2(netPct),
    netOnRevenuePct: revenue > 0 ? r2((net / revenue) * 100) : null,
    netPerKg: kg > 0 ? r2(net / kg) : null,
    costToDatePerKg: kg > 0 ? r2(toDate / kg) : null,
    quotedVaPct: quotedVaPct === null ? null : r2(quotedVaPct),
    variancePct: netPct !== null && quotedVaPct !== null ? r2(netPct - quotedVaPct) : null,
    loss: net < 0,
    belowMinVa: netPct !== null && netPct < minVa - 1e-9,
  };
}

export function computePoProgress(input: PoProgressInput): PoProgressResult {
  const { asOf, rates } = input;
  const notes: string[] = [];
  const used = new Map<string, RateRef>();
  const use = (rs: RateRef[]) => rs.forEach((r) => used.set(`${r.kind}|${r.subject}|${r.effectiveFrom}`, r));
  const items: Omit<CostItem, 'interestToDate' | 'interestProjected' | 'payDate'>[] = [];
  const push = (it: Omit<CostItem, 'interestToDate' | 'interestProjected' | 'payDate' | 'ratePerKg'>) => {
    use(it.rates);
    items.push({ ...it, ratePerKg: it.kg > 0 ? r2(it.amount / it.kg) : 0 });
  };

  const zincToday = (pickRate(rates, 'ZINC_PCT', null, asOf)?.value ?? 0) / 100;
  const galvFactor = input.galvanised ? 1 + zincToday : 1;

  // Planned quantities.
  const plannedBySection = new Map<string, number>();
  for (const p of input.planned) plannedBySection.set(p.sectionKey, (plannedBySection.get(p.sectionKey) ?? 0) + p.kg);
  const plannedBlackKg = input.planned.length ? sum(input.planned, (p) => p.kg) : input.plannedFallbackKg;
  if (!input.planned.length) notes.push(plannedBlackKg > 0 ? 'No BOM yet: the quoted quantity is used as the planned weight (RM balance priced at the default wastage and family rates where no section is known).' : 'No BOM and no quoted weight: estimate to complete is 0.');
  const plannedDispatchKg = plannedBlackKg * galvFactor;

  // ---- RM received.
  const doneBySection = new Map<string, number>();
  const missingRm = new Set<string>();
  for (const lot of input.receipts) {
    if (!(ACCEPTED_DECISIONS as readonly string[]).includes(lot.decision)) continue;
    const kg = lotKg(lot, input.sectionKgm);
    doneBySection.set(lot.sectionKey, (doneBySection.get(lot.sectionKey) ?? 0) + kg);
    const inv = lot.invoiceRate && lot.invoiceRate > 0 ? { kind: 'INVOICE', subject: lot.receiptNo, value: lot.invoiceRate, unit: 'Rs/kg', effectiveFrom: lot.date } : null;
    const ordered = inv ?? orderedRateRef(input, lot.sectionKey, lot.date);
    const rate = ordered ? null : rmRateOn(rates, lot.sectionKey, lot.date);
    if (!rate && !ordered) missingRm.add(lot.sectionKey);
    const debit = lot.debitAmount ?? 0;
    push({
      category: 'RM',
      basis: 'ACTUAL',
      date: lot.date,
      kg: r3(kg),
      amount: r2(kg * (ordered?.value ?? rate?.value ?? 0) - debit),
      ref: `Receipt ${lot.receiptNo} lot #${lot.lotId}`,
      rates: ordered ? [ordered] : rate ? [ref(rate)] : [],
      note:
        [lot.wtKg && lot.wtKg > 0 ? null : 'weight = measured length x nos x kg/m', inv ? 'actual invoice rate' : ordered ? 'ordered rate (indent "Ordered to")' : null, debit ? `debit note Rs ${r2(debit)} deducted` : null, rate || ordered ? null : 'no RM rate']
          .filter(Boolean)
          .join('; ') || null,
    });
  }
  // ---- RM pulled from store stock.
  for (const s of input.stockPulls) {
    if (!(s.barsPulled > 0)) continue;
    const kg = (s.barLengthMm / 1000) * s.barsPulled * (input.sectionKgm[s.sectionKey] ?? 0);
    doneBySection.set(s.sectionKey, (doneBySection.get(s.sectionKey) ?? 0) + kg);
    const rate = rmRateOn(rates, s.sectionKey, s.date);
    if (!rate) missingRm.add(s.sectionKey);
    push({
      category: 'RM_STOCK',
      basis: 'ACTUAL',
      date: s.date,
      kg: r3(kg),
      amount: r2(kg * (rate?.value ?? 0)),
      ref: `Job ${s.jobNo} booking #${s.bookingId}`,
      rates: rate ? [ref(rate)] : [],
      note: `${s.barsPulled} bar(s) x ${s.barLengthMm} mm at book rate${rate ? '' : ' – no RM rate'}`,
    });
  }

  // ---- Fabrication.
  const fabRow = input.fabPerKg ? null : pickRate(rates, 'FAB_RATE', FAB_FALLBACK_CAT, asOf, false);
  const fabRate = input.fabPerKg?.value ?? (fabRow && fabRow.unit === 'Rs/kg' ? fabRow.value : 0);
  const fabRates: RateRef[] = input.fabPerKg ? [{ kind: 'COSTING_FAB', subject: input.fabPerKg.ref, value: r2(input.fabPerKg.value), unit: 'Rs/kg', effectiveFrom: '' }] : fabRow ? [ref(fabRow)] : [];
  if (!input.fabPerKg) notes.push(fabRow ? `No applied costing: fabrication at FAB_RATE ${FAB_FALLBACK_CAT} Rs ${fabRow.value}/kg.` : 'No applied costing and no FAB_RATE: fabrication costed at 0.');
  for (const p of input.produced) push({ category: 'FAB', basis: 'STANDARD', date: p.date, kg: r3(p.kg), amount: r2(p.kg * fabRate), ref: p.ref, rates: fabRates, note: null, labourBy: p.labourBy ?? null });
  const producedKg = sum(input.produced, (p) => p.kg);
  // ---- Outside job work (threading at GMD etc.) at the rate contract.
  for (const j of input.jobWork ?? []) push({ category: 'JOB_WORK', basis: j.amount === null ? 'STANDARD' : 'ACTUAL', date: j.date, kg: r3(j.kg), amount: r2(j.amount ?? 0), ref: j.ref, rates: [], note: j.note });

  // ---- Galvanising.
  if (input.galvanised) {
    for (const g of input.galvOut) {
      const f = galvPerKgBlack(rates, g.date);
      // Zinc shown on its own line (user 05-12-2026); labour + transport stay under galvanising. Same total.
      const zp = (pickRate(rates, 'ZINC_PCT', null, g.date)?.value ?? 0) / 100;
      const zr = pickRate(rates, 'ZINC_RATE', null, g.date)?.value ?? 0;
      const zincPerKg = zp * zr;
      push({ category: 'GALV', basis: 'STANDARD', date: g.date, kg: r3(g.kg), amount: r2(g.kg * (f.value - zincPerKg)), ref: g.ref, rates: f.rates, note: f.missing ? 'GI cost master incomplete' : null });
      if (zincPerKg > 0) push({ category: 'ZINC', basis: 'STANDARD', date: g.date, kg: r3(g.kg), amount: r2(g.kg * zincPerKg), ref: g.ref, rates: f.rates, note: `pick-up ${r2(zp * 100)} % x zinc Rs ${zr}/kg` });
    }
  }
  const galvOutKg = sum(input.galvOut, (g) => g.kg);
  const galvanisedKg = sum(input.galvIn, (g) => g.kg);

  // ---- Freight, inspection + packing, bought-out: standard on the dispatched kg.
  const exWorks = !String(input.destState ?? '').trim();
  const dispatchedKg = sum(input.dispatches, (d) => d.kg);
  const boShareOf = (kg: number) => (plannedDispatchKg > 0 ? kg / plannedDispatchKg : 0);
  for (const d of input.dispatches) {
    const fr = exWorks ? null : pickRate(rates, 'FREIGHT_MT', input.destState, d.date);
    if (fr) push({ category: 'FREIGHT', basis: 'STANDARD', date: d.date, kg: r3(d.kg), amount: r2((d.kg / 1000) * fr.value), ref: d.ref, rates: [ref(fr)], note: 'no freight bill in the app: master Rs/MT x dispatched kg' });
    const insp = pickRate(rates, 'INSPECTION', null, d.date);
    const pack = pickRate(rates, 'PACKING', null, d.date);
    if (insp || pack)
      push({ category: 'INSP_PACK', basis: 'STANDARD', date: d.date, kg: r3(d.kg), amount: r2(d.kg * ((insp?.value ?? 0) + (pack?.value ?? 0))), ref: d.ref, rates: [insp, pack].filter((x): x is RateRow => !!x).map(ref), note: 'master Rs/kg x dispatched kg' });
    if (input.boPerKg && input.boPerKg.value > 0) {
      const amt = input.boPerKg.value * plannedBlackKg * boShareOf(d.kg);
      push({ category: 'BOUGHT_OUT', basis: 'STANDARD', date: d.date, kg: 0, amount: r2(amt), ref: d.ref, rates: [{ kind: 'COSTING_BO', subject: input.boPerKg.ref, value: r2(input.boPerKg.value), unit: 'Rs/kg black', effectiveFrom: '' }], note: 'costing purchase value pro rata to the dispatched share' });
    }
  }
  if (exWorks) notes.push('No destination state: ex-works, no freight.');

  // ---- Rework of this PO (Puja 30-11): actual cost of the rework orders, booked here (the rework order bills Rs 0).
  for (const r of input.reworkCosts ?? []) {
    if (!(r.amount > 0)) continue;
    push({ category: 'REWORK', basis: 'ACTUAL', date: r.date, kg: 0, amount: r2(r.amount), ref: r.ref, rates: [], note: r.note });
  }
  if (input.reworkCosts?.length) notes.push(`Rework cost of Rs ${r2(sum(input.reworkCosts, (r) => Math.max(0, r.amount)))} booked against this PO (rework orders bill Rs 0).`);
  notes.push('Freight, inspection, packing and bought-out have no actual cost entry in the app: standard (master rate x dispatched kg).');

  // ---- Estimate to complete (Costing Master as on today).
  const etcItems: typeof items = [];
  const etc = (it: Omit<CostItem, 'interestToDate' | 'interestProjected' | 'payDate' | 'ratePerKg' | 'basis' | 'date'>) => {
    if (!(it.amount > 0)) return;
    use(it.rates);
    etcItems.push({ ...it, basis: 'ETC', date: asOf, ratePerKg: it.kg > 0 ? r2(it.amount / it.kg) : 0 });
  };
  const wastageOf = (key: string) => pickRate(rates, 'WASTAGE_PCT', key, asOf, true);
  if (input.planned.length) {
    for (const [key, kg] of plannedBySection) {
      const w = wastageOf(key);
      const need = kg * (1 + (w?.value ?? 0) / 100);
      const bal = Math.max(0, need - (doneBySection.get(key) ?? 0));
      if (bal <= 1e-6) continue;
      const ordered = orderedRateRef(input, key, asOf);
      const rate = ordered ? null : rmRateOn(rates, key, asOf);
      if (!rate && !ordered) missingRm.add(key);
      etc({
        category: 'RM',
        kg: r3(bal),
        amount: r2(bal * (ordered?.value ?? rate?.value ?? 0)),
        ref: `ETC ${key}`,
        rates: [...(ordered ? [ordered] : []), ...[rate, w].filter((x): x is RateRow => !!x).map(ref)],
        note: `planned ${r3(kg)} kg + ${w?.value ?? 0}% wastage - ${r3(doneBySection.get(key) ?? 0)} kg received/pulled${ordered ? '; at the ordered rate' : ''}`,
      });
    }
  } else if (plannedBlackKg > 0) {
    // No BOM: average RM rate actually booked, else 0 (flagged).
    const doneKg = [...doneBySection.values()].reduce((a, b) => a + b, 0);
    const doneAmt = sum(items.filter((i) => i.category === 'RM' || i.category === 'RM_STOCK'), (i) => i.amount);
    const avg = doneKg > 0 ? doneAmt / doneKg : 0;
    const w = wastageOf('DEFAULT');
    const bal = Math.max(0, plannedBlackKg * (1 + (w?.value ?? 0) / 100) - doneKg);
    if (!avg && bal > 0) notes.push('No BOM and no RM booked yet: RM balance cannot be priced (0 used).');
    etc({ category: 'RM', kg: r3(bal), amount: r2(bal * avg), ref: 'ETC (no BOM)', rates: w ? [ref(w)] : [], note: `average RM rate booked so far Rs ${r2(avg)}/kg` });
  }
  const fabToday = input.fabPerKg?.value ?? (pickRate(rates, 'FAB_RATE', FAB_FALLBACK_CAT, asOf, false)?.value ?? 0);
  const fabBal = Math.max(0, plannedBlackKg - producedKg);
  etc({ category: 'FAB', kg: r3(fabBal), amount: r2(fabBal * fabToday), ref: 'ETC fabrication', rates: fabRates, note: null });
  if (input.galvanised) {
    const gBal = Math.max(0, plannedBlackKg - galvOutKg);
    const f = galvPerKgBlack(rates, asOf);
    etc({ category: 'GALV', kg: r3(gBal), amount: r2(gBal * f.value), ref: 'ETC galvanising', rates: f.rates, note: null });
  }
  const dBal = Math.max(0, plannedDispatchKg - dispatchedKg);
  const frToday = exWorks ? null : pickRate(rates, 'FREIGHT_MT', input.destState, asOf);
  if (frToday) etc({ category: 'FREIGHT', kg: r3(dBal), amount: r2((dBal / 1000) * frToday.value), ref: 'ETC freight', rates: [ref(frToday)], note: null });
  else if (!exWorks) notes.push(`No FREIGHT_MT rate for ${input.destState}: freight 0.`);
  const inspT = pickRate(rates, 'INSPECTION', null, asOf);
  const packT = pickRate(rates, 'PACKING', null, asOf);
  etc({ category: 'INSP_PACK', kg: r3(dBal), amount: r2(dBal * ((inspT?.value ?? 0) + (packT?.value ?? 0))), ref: 'ETC inspection + packing', rates: [inspT, packT].filter((x): x is RateRow => !!x).map(ref), note: null });
  if (input.boPerKg && input.boPerKg.value > 0)
    etc({ category: 'BOUGHT_OUT', kg: 0, amount: r2(input.boPerKg.value * plannedBlackKg * boShareOf(dBal)), ref: 'ETC bought-out', rates: [], note: null });
  if (missingRm.size) notes.push(`No RM rate (size or family) for: ${[...missingRm].join(', ')} – costed at 0.`);

  // ---- Interest.
  const intRow = pickRate(rates, 'INTEREST_PCT', null, asOf);
  const intPct = intRow?.value ?? DEFAULT_INTEREST_PCT;
  if (intRow) use([ref(intRow)]);
  else notes.push(`No INTEREST_PCT in the Costing Master: ${DEFAULT_INTEREST_PCT}% per 30 days used.`);
  const lastDispatch = input.dispatches.length ? input.dispatches.map((d) => d.date).sort().pop()! : null;
  const fullyDispatched = plannedDispatchKg > 0 && dispatchedKg >= plannedDispatchKg * FULL_DISPATCH_SHARE;
  const coll = expectedCollection({ lastDispatch, fullyDispatched, deliveryDue: input.deliveryDue, asOf, termsDays: input.paymentTermsDays });
  const withInterest = (it: (typeof items)[number]): CostItem => {
    const credit = it.category === 'RM' || it.category === 'RM_STOCK' ? RM_CREDIT_DAYS : OTHER_CREDIT_DAYS;
    const payDate = addDays(it.date, credit);
    const i = interestOn(it.amount, payDate, coll.date, asOf, intPct);
    return { ...it, payDate, interestToDate: r2(i.toDate), interestProjected: r2(i.projected) };
  };
  const all = [...items, ...etcItems].map(withInterest);

  // ---- Revenue.
  const poLineValue = sum(input.poLines, lineValue);
  const poValue = input.poLines.length ? poLineValue : (input.fallbackPoValue ?? 0);
  if (!input.poLines.length) notes.push(input.fallbackPoValue ? 'No PO lines: order value from the order lines / contract value.' : 'No PO value: revenue 0.');
  const billed = sum(input.invoices, (i) => i.amount);
  const billedKg = sum(input.invoices, (i) => i.wtKg ?? 0) || (input.invoices.length ? dispatchedKg : 0);
  const unbilledShare = plannedDispatchKg > 0 ? Math.max(0, 1 - billedKg / plannedDispatchKg) : input.invoices.length ? 0 : 1;
  const revenue = input.invoices.length ? billed + poValue * unbilledShare : poValue;
  if (input.invoices.length) notes.push(`Revenue = billed Rs ${r2(billed)} (taxable) + PO value of the unbilled ${r2(unbilledShare * 100)}%.`);

  const minVaRow = pickRate(rates, 'MIN_VA_PCT', null, asOf);
  const minVa = minVaRow?.value ?? DEFAULT_MIN_VA_PCT;
  if (minVaRow) use([ref(minVaRow)]);

  const toDate = sum(all.filter((i) => i.basis !== 'ETC'), (i) => i.amount);
  const etcTotal = sum(all.filter((i) => i.basis === 'ETC'), (i) => i.amount);
  const iToDate = sum(all, (i) => i.interestToDate);
  const iProj = sum(all, (i) => i.interestProjected);
  const orderKg = plannedDispatchKg;
  const total = { ...project(revenue, toDate, etcTotal, iToDate, iProj, orderKg, input.quotedVaPct, minVa), poValue: r2(poValue), billed: r2(billed), kg: r3(orderKg) };

  // ---- Per PO line: order cost shared by PO value.
  const lines: LineProjection[] = input.poLines.map((l) => {
    const v = lineValue(l);
    const share = poLineValue > 0 ? v / poLineValue : input.poLines.length ? 1 / input.poLines.length : 0;
    const wu = WT_UNIT(l.unit);
    const kg = wu && l.qty !== null ? l.qty * wu : orderKg * share;
    return {
      ...project(revenue * share, toDate * share, etcTotal * share, iToDate * share, iProj * share, kg, l.quotedVaPct ?? input.quotedVaPct, minVa),
      id: l.id,
      lineNo: l.lineNo,
      description: l.description,
      unit: l.unit,
      qty: l.qty,
      rate: l.rate,
      poValue: r2(v),
      share: r3(share),
      kg: r3(kg),
    };
  });
  if (input.poLines.length > 1) notes.push('Costs are booked per order, not per PO line: each line carries the order cost in proportion to its PO value.');

  const byCategory = COST_CATEGORIES.map((c) => {
    const xs = all.filter((i) => i.category === c);
    return {
      category: c,
      label: COST_LABELS[c],
      toDate: r2(sum(xs.filter((i) => i.basis !== 'ETC'), (i) => i.amount)),
      etc: r2(sum(xs.filter((i) => i.basis === 'ETC'), (i) => i.amount)),
      interestToDate: r2(sum(xs, (i) => i.interestToDate)),
      interestProjected: r2(sum(xs, (i) => i.interestProjected)),
    };
  }).filter((c) => c.toDate || c.etc);

  const pct = (a: number, b: number) => (b > 0 ? r2(Math.min(100, (a / b) * 100)) : 0);
  return {
    asOf,
    total,
    lines,
    byCategory,
    items: all,
    progress: {
      plannedBlackKg: r3(plannedBlackKg),
      plannedDispatchKg: r3(plannedDispatchKg),
      costPct: pct(toDate, toDate + etcTotal),
      producedKg: r3(producedKg),
      producedPct: pct(producedKg, plannedBlackKg),
      galvanisedKg: r3(galvanisedKg),
      galvanisedPct: input.galvanised ? pct(galvanisedKg, plannedDispatchKg) : 0,
      dispatchedKg: r3(dispatchedKg),
      dispatchedPct: pct(dispatchedKg, plannedDispatchKg),
    },
    collection: { date: coll.date, basis: coll.basis, termsDays: input.paymentTermsDays },
    interestPct: { value: intPct, effectiveFrom: intRow?.effectiveFrom ?? null },
    minVaPct: minVa,
    ratesUsed: [...used.values()].sort((a, b) => a.kind.localeCompare(b.kind) || a.subject.localeCompare(b.subject) || a.effectiveFrom.localeCompare(b.effectiveFrom)),
    notes,
  };
}

/** One open PO in the Control Tower profit roll-up. */
export interface PoProfitRow {
  orderId: number;
  poNumber: string;
  client: string | null;
  poValue: number;
  revenue: number;
  costToDate: number;
  etc: number;
  projectedCost: number;
  interestToDate: number;
  projectedInterest: number;
  net: number;
  netPct: number | null;
  netPerKg: number | null;
  quotedVaPct: number | null;
  variancePct: number | null;
  loss: boolean;
  belowMinVa: boolean;
  costPct: number;
  producedPct: number;
  galvanisedPct: number;
  dispatchedPct: number;
  /** No cost basis (no BOM / costing / RM booked): projected cost is far below revenue, net % is not meaningful. */
  incomplete: boolean;
  /** Every PO line is priced per kg / MT (VA floor = MIN_VA_PCT); else per set / no. / m (VA_FLOOR_PCT). */
  weightBasis: boolean;
}

/** Fabricated steel never costs under half its selling value: below that the estimate is missing data. */
export const MIN_COST_SHARE = 0.5;

export const toProfitRow = (o: { orderId: number; poNumber: string; client: string | null }, r: PoProgressResult): PoProfitRow => ({
  ...o,
  poValue: r.total.poValue,
  revenue: r.total.revenue,
  costToDate: r.total.costToDate,
  etc: r.total.etc,
  projectedCost: r.total.projectedCost,
  interestToDate: r.total.interestToDate,
  projectedInterest: r.total.projectedInterest,
  net: r.total.net,
  netPct: r.total.netPct,
  netPerKg: r.total.netPerKg,
  quotedVaPct: r.total.quotedVaPct,
  variancePct: r.total.variancePct,
  loss: r.total.loss,
  belowMinVa: r.total.belowMinVa,
  costPct: r.progress.costPct,
  producedPct: r.progress.producedPct,
  galvanisedPct: r.progress.galvanisedPct,
  dispatchedPct: r.progress.dispatchedPct,
  incomplete: r.total.revenue > 0 && r.total.projectedCost < r.total.revenue * MIN_COST_SHARE,
  weightBasis: isWeightBasis(r.lines.map((l) => l.unit)),
});
