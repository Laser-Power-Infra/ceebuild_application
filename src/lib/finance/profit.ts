// Financial module formulas (Puja Agarwal, mail of 01-12-2026 "Financial module – profit at any point
// in time"). Pure functions; the loader is src/modules/finance/server/profit.ts.
//
//   Earned profit    = billed value − cost of the quantity dispatched
//                      (cost of dispatched = projected total cost × dispatched kg / planned kg)
//   Projected profit = PO value − (actual cost to date + estimate to complete)
//   VA %             = (sales value − total cost) / total cost × 100  (same basis as the costing: VA on
//                      total cost including zinc)
//   Flag             = RED below the minimum VA (Costing Master MIN_VA_PCT, 8 %), AMBER below the quoted VA
//   Interest         = cost × days blocked (payment → collection, actual receipt date once collected)
//                      × INTEREST_PCT (% per 30 days, Costing Master)

export const r2 = (n: number) => Math.round(n * 100) / 100;
const sum = <T>(xs: T[], f: (x: T) => number) => xs.reduce((a, x) => a + f(x), 0);

export type VaFlag = 'RED' | 'AMBER' | 'OK';

export function vaPct(sales: number | null, cost: number | null): number | null {
  if (sales === null || cost === null || !(cost > 0)) return null;
  return r2(((sales - cost) / cost) * 100);
}

export function vaFlag(actual: number | null, quoted: number | null, minVa: number): VaFlag | null {
  if (actual === null) return null;
  if (actual < minVa) return 'RED';
  if (quoted !== null && actual < quoted) return 'AMBER';
  return 'OK';
}

/** Cost of the quantity dispatched: projected total cost pro rata to dispatched / planned kg (capped at 100 %). */
export function costOfDispatched(projectedCost: number, plannedKg: number, dispatchedKg: number): number | null {
  if (!(plannedKg > 0)) return null;
  return r2(projectedCost * Math.min(1, Math.max(0, dispatchedKg) / plannedKg));
}

export function earnedProfit(billed: number | null, costDispatched: number | null): number | null {
  if (billed === null || costDispatched === null) return null;
  return r2(billed - costDispatched);
}

export function projectedProfit(poValue: number | null, actualToDate: number, estimateToComplete: number): number | null {
  if (poValue === null) return null;
  return r2(poValue - (actualToDate + estimateToComplete));
}

/** Interest on `amount` blocked for `days` at `pctPer30` % per 30 days. */
export function interestFor(amount: number, days: number, pctPer30: number): number {
  return r2((amount * Math.max(0, days) * pctPer30) / 100 / 30);
}

/** Days money is blocked: from the cost date to the collection (actual receipt date when collected, else expected, never beyond today for "to date"). */
export function daysBlocked(costDate: string, collectDate: string, asOf: string): { toDate: number; projected: number } {
  const d = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
  const end = collectDate < asOf ? collectDate : asOf;
  return { toDate: Math.max(0, d(costDate, end)), projected: Math.max(0, d(costDate, collectDate)) };
}

/** Weighted-average rate of purchase lines (amount / qty); null when no quantity. */
export function weightedAvgRate(lines: { qty: number | null; amount: number | null }[]): number | null {
  const q = sum(lines, (l) => (l.qty && l.qty > 0 && l.amount !== null ? l.qty : 0));
  const a = sum(lines, (l) => (l.qty && l.qty > 0 && l.amount !== null ? l.amount : 0));
  return q > 0 ? a / q : null;
}

/** What a purchase line is for (ledger / item / narration wording). */
export type PurchaseHead = 'RM' | 'FREIGHT_IN' | 'FREIGHT_OUT' | 'TESTING' | 'CONSUMABLE' | 'OTHER';
export function purchaseHead(l: { ledgerName?: string | null; itemName?: string | null; narration?: string | null }): PurchaseHead {
  const s = `${l.ledgerName ?? ''} | ${l.itemName ?? ''} | ${l.narration ?? ''}`;
  if (/(freight|cartage|transport|carriage).{0,12}(out|outward)|outward\s*(freight|transport)/i.test(s)) return 'FREIGHT_OUT';
  if (/freight|cartage|transport|carriage|loading|unloading/i.test(s)) return 'FREIGHT_IN';
  if (/\bnabl\b|testing|test\s*charge|lab\b|laboratory|inspection\s*charge|tpi/i.test(s)) return 'TESTING';
  if (/consumable|gas|oxygen|electrode|welding\s*rod|grinding|cutting\s*wheel|paint|thinner/i.test(s)) return 'CONSUMABLE';
  if (/angle|channel|flat|plate|beam|joist|\bisa\b|\bismc\b|\bismb\b|pipe|rod|round|steel|\bms\b|\bhr\b|rm\s*purchase|purchase\s*-?\s*steel/i.test(s)) return 'RM';
  return 'OTHER';
}

/** Normalised reference for matching (PO / challan / invoice numbers): upper-case letters and digits only. */
export const normRef = (s: string | null | undefined) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/**
 * True when a Tally reference names the given key (a PO no., challan no., invoice no.): equal after
 * normalising, or the reference contains the key (min. 5 characters, so "12" never matches).
 */
export function refMatches(ref: string | null | undefined, key: string | null | undefined): boolean {
  const a = normRef(ref);
  const b = normRef(key);
  if (!a || !b) return false;
  if (a === b) return true;
  return b.length >= 5 && a.includes(b);
}

// ---------------------------------------------------------------- fabrication labour (contractor)

export interface ContractLine {
  partyId: number;
  partyName: string;
  process: string | null;
  rateBasis: string | null;
  rate: number;
  effectiveFrom: string;
  validTo: string | null;
  sizeFromMm: number | null;
  sizeToMm: number | null;
}

/**
 * Contractor labour Rs/kg on `date`: per process the per-kg line in force (latest effective date; a
 * line with a size band only when `sizeMm` falls in it), summed over processes. Where several
 * contractors quote the same process the average is used. Lines per piece / hole / cut / metre of
 * weld cannot be turned into Rs/kg without counts – they are listed in `notPerKg`.
 */
export function contractorRatePerKg(lines: ContractLine[], date: string, sizeMm: number | null = null) {
  const live = lines.filter((l) => l.effectiveFrom <= date && (!l.validTo || l.validTo >= date));
  const inBand = (l: ContractLine) => (l.sizeFromMm === null && l.sizeToMm === null) || (sizeMm !== null && (l.sizeFromMm === null || sizeMm >= l.sizeFromMm) && (l.sizeToMm === null || sizeMm <= l.sizeToMm));
  const perKg = live.filter((l) => (l.rateBasis ?? 'KG').toUpperCase() === 'KG' && inBand(l));
  const notPerKg = live.filter((l) => (l.rateBasis ?? 'KG').toUpperCase() !== 'KG');
  // latest line per contractor + process
  const latest = new Map<string, ContractLine>();
  for (const l of perKg.sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? 1 : -1))) {
    const k = `${l.partyId}|${(l.process ?? 'ALL').toUpperCase()}`;
    if (!latest.has(k)) latest.set(k, l);
  }
  const byProcess = new Map<string, number[]>();
  for (const l of latest.values()) {
    const p = (l.process ?? 'ALL').toUpperCase();
    byProcess.set(p, [...(byProcess.get(p) ?? []), l.rate]);
  }
  const processes = [...byProcess.entries()].map(([process, rates]) => ({ process, rate: sum(rates, (x) => x) / rates.length, contractors: rates.length }));
  const value = processes.length ? sum(processes, (p) => p.rate) : null;
  return { value: value === null ? null : Math.round(value * 10000) / 10000, processes, notPerKg };
}

/** Production operations a contractor process covers (contract process → production_entries.operation). */
const PROCESS_OPS: Record<string, string[]> = {
  CUTTING: ['CROPPING', 'SHEARING', 'CUTTING'],
  HOLING: ['PUNCHING', 'DRILLING'],
  BENDING: ['BENDING'],
  WELDING: ['WELDING'],
  MARKING: ['NUMBERING', 'MARKING'],
  NOTCHING: ['NOTCHING'],
  THREADING: ['THREADING'],
};
/** Default process of a unit basis when the rate line has none. */
const BASIS_PROCESS: Record<string, string> = { PIECE: 'CUTTING', CUT: 'CUTTING', HOLE: 'HOLING', RM_WELD: 'WELDING' };
const procKey = (p: string) => {
  const t = p.toUpperCase();
  if (/CUT|CROP|SHEAR/.test(t)) return 'CUTTING';
  if (/HOL|PUNCH|DRILL/.test(t)) return 'HOLING';
  if (/BEND/.test(t)) return 'BENDING';
  if (/WELD/.test(t)) return 'WELDING';
  if (/MARK|NUMBER|STAMP/.test(t)) return 'MARKING';
  if (/NOTCH/.test(t)) return 'NOTCHING';
  if (/THREAD/.test(t)) return 'THREADING';
  return t.trim();
};
/** Largest dimension of a section key ("ISA75X75X6" → 75), for the size band of a rate line. */
export function sectionSizeMm(sectionKey: string | null | undefined): number | null {
  const n = (String(sectionKey ?? '').match(/\d+(?:\.\d+)?/g) ?? []).map(Number);
  return n.length ? Math.max(...n) : null;
}

/** One production entry with the per-piece counts of its mark (drawing features); null = not stored. */
export interface ProdCount {
  date: string;
  ref: string;
  markNo: string;
  operation: string;
  pieces: number;
  sectionKey: string | null;
  holesPerPc: number | null;
  weldMPerPc: number | null;
}
/**
 * Holes and weld metres per piece of a mark from its drawing features. No features stored for the mark
 * = null (not known); features stored but none of the kind = 0. A weld without a length = null.
 */
export function markFeatureCounts(features: { kind: string; count: number | null; positions: string | null; weldLength: number | null }[]): { holesPerPc: number | null; weldMPerPc: number | null } {
  if (!features.length) return { holesPerPc: null, weldMPerPc: null };
  const npos = (p: string | null) => (p ?? '').split(/[,;]+/).map((x) => x.trim()).filter(Boolean).length;
  let holes = 0;
  let weld: number | null = 0;
  for (const f of features) {
    const k = f.kind.toUpperCase();
    if (k === 'HOLE') holes += npos(f.positions) || f.count || 0;
    if (k === 'WELD') {
      if (f.weldLength === null || !(f.weldLength > 0)) weld = null;
      else if (weld !== null) weld += (f.weldLength * (f.count && f.count > 0 ? f.count : Math.max(1, npos(f.positions)))) / 1000;
    }
  }
  return { holesPerPc: holes, weldMPerPc: weld === null ? null : Math.round(weld * 1000) / 1000 };
}

export interface UnitLabourItem {
  date: string;
  ref: string;
  process: string;
  basis: string;
  qty: number;
  rate: number;
  amount: number;
  note: string;
}

/**
 * Fabrication labour on contractor rate lines per piece / hole / cut / running metre of weld (Puja
 * 01-12-2026, contractor billing): for every production entry whose operation belongs to the line's
 * process (CUTTING ← cropping / shearing, HOLING ← punching / drilling, WELDING, BENDING, MARKING ←
 * numbering; a line without a process: piece / cut → cutting, hole → holing, weld → welding), in force
 * on the entry date and (size band) for the entry's section:
 *   PIECE = pieces · CUT = pieces at the operation (one cut per piece) · HOLE = pieces × holes per piece
 *   (drawing features of the mark) · RM_WELD = pieces × weld metres per piece (drawing features).
 * Where a count is not stored the line is listed in `missing` with the reason – no amount is guessed.
 * Several contractors quoting the same process + basis: average rate (as for the per-kg lines).
 */
export function unitLabour(lines: ContractLine[], entries: ProdCount[]) {
  const unit = lines.filter((l) => ['PIECE', 'HOLE', 'CUT', 'RM_WELD'].includes((l.rateBasis ?? 'KG').toUpperCase()));
  const items: UnitLabourItem[] = [];
  const missing = new Map<string, string>();
  for (const e of entries) {
    const op = e.operation.toUpperCase();
    const size = sectionSizeMm(e.sectionKey);
    const live = unit.filter(
      (l) =>
        l.effectiveFrom <= e.date &&
        (!l.validTo || l.validTo >= e.date) &&
        ((l.sizeFromMm === null && l.sizeToMm === null) || (size !== null && (l.sizeFromMm === null || size >= l.sizeFromMm) && (l.sizeToMm === null || size <= l.sizeToMm))),
    );
    // latest line per contractor + process + basis, averaged across contractors
    const latest = new Map<string, ContractLine>();
    for (const l of [...live].sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? 1 : -1))) {
      const basis = (l.rateBasis ?? '').toUpperCase();
      const proc = l.process ? procKey(l.process) : BASIS_PROCESS[basis];
      if (!(PROCESS_OPS[proc] ?? [proc]).includes(op)) continue;
      const k = `${l.partyId}|${proc}|${basis}`;
      if (!latest.has(k)) latest.set(k, l);
    }
    const byPB = new Map<string, number[]>();
    for (const [k, l] of latest) {
      const pb = k.split('|').slice(1).join('|');
      byPB.set(pb, [...(byPB.get(pb) ?? []), l.rate]);
    }
    for (const [pb, rates] of byPB) {
      const [process, basis] = pb.split('|');
      const rate = sum(rates, (x) => x) / rates.length;
      let qty: number | null = e.pieces;
      let how = `${e.pieces} pcs`;
      if (basis === 'CUT') how = `${e.pieces} cuts (1 per piece)`;
      if (basis === 'HOLE') {
        qty = e.holesPerPc === null ? null : e.pieces * e.holesPerPc;
        how = `${e.pieces} pcs × ${e.holesPerPc} holes`;
        if (qty === null) missing.set(`HOLE|${e.markNo}`, `Holes per piece of mark ${e.markNo} not stored (drawing features)`);
      }
      if (basis === 'RM_WELD') {
        qty = e.weldMPerPc === null ? null : e.pieces * e.weldMPerPc;
        how = `${e.pieces} pcs × ${e.weldMPerPc} m weld`;
        if (qty === null) missing.set(`RM_WELD|${e.markNo}`, `Weld length of mark ${e.markNo} not stored (drawing features)`);
      }
      if (qty === null) continue;
      items.push({ date: e.date, ref: e.ref, process, basis, qty, rate, amount: qty * rate, note: `${how} × Rs ${Math.round(rate * 100) / 100}/${basis === 'RM_WELD' ? 'm weld' : basis.toLowerCase()} (${process.toLowerCase()})` });
    }
  }
  return { items, missing: [...missing.values()], hasUnitLines: unit.length > 0 };
}

// ---------------------------------------------------------------- roll-ups and trend

export interface ProfitRow {
  orderId: number;
  project: string | null;
  client: string | null;
  revenue: number;
  cost: number;
  profit: number;
}
export interface RollUpRow {
  key: string;
  revenue: number;
  cost: number;
  profit: number;
  vaPct: number | null;
  /** Share of the total profit, %. */
  sharePct: number | null;
  orders: number;
}

/** Group profit rows by project / client / company, each with VA % and its share of the total profit. */
export function rollUp(rows: ProfitRow[], by: 'project' | 'client' | 'company'): RollUpRow[] {
  const total = sum(rows, (r) => r.profit);
  const m = new Map<string, RollUpRow>();
  for (const r of rows) {
    const key = by === 'company' ? 'Company total' : (by === 'project' ? r.project : r.client)?.trim() || '(not set)';
    const g = m.get(key) ?? { key, revenue: 0, cost: 0, profit: 0, vaPct: null, sharePct: null, orders: 0 };
    g.revenue += r.revenue;
    g.cost += r.cost;
    g.profit += r.profit;
    g.orders += 1;
    m.set(key, g);
  }
  return [...m.values()]
    .map((g) => ({ ...g, revenue: r2(g.revenue), cost: r2(g.cost), profit: r2(g.profit), vaPct: vaPct(g.revenue, g.cost), sharePct: total !== 0 ? r2((g.profit / total) * 100) : null }))
    .sort((a, b) => b.profit - a.profit);
}

export interface TrendEntry {
  date: string;
  kind: 'BILLED' | 'COST' | 'COLLECTED';
  amount: number;
}
/** Month-wise billed, cost incurred, collected and (billed − cost) per month, oldest first. */
export function monthTrend(entries: TrendEntry[]) {
  const m = new Map<string, { month: string; billed: number; cost: number; collected: number }>();
  for (const e of entries) {
    const month = e.date.slice(0, 7);
    const g = m.get(month) ?? { month, billed: 0, cost: 0, collected: 0 };
    if (e.kind === 'BILLED') g.billed += e.amount;
    else if (e.kind === 'COST') g.cost += e.amount;
    else g.collected += e.amount;
    m.set(month, g);
  }
  return [...m.values()].sort((a, b) => (a.month < b.month ? -1 : 1)).map((g) => ({ month: g.month, billed: r2(g.billed), cost: r2(g.cost), collected: r2(g.collected), profit: r2(g.billed - g.cost) }));
}

// ---- Bank / BG / LC charges and actual interest allocated to orders (banking mail 01-12-2026 19:33:
// "booked month-wise and allocated to orders, so order profit includes the actual interest and BG/LC charges").
/** acc_bank_charges kinds that are interest (actual cost of money); the rest are bank / BG / LC charges. */
export const BANK_INTEREST_KINDS = ['INTEREST', 'DISCOUNT_INTEREST', 'BOE_DISCOUNT'] as const;
export const isBankInterestKind = (k: string) => (BANK_INTEREST_KINDS as readonly string[]).includes(k.toUpperCase());

export interface BankChargeRow {
  id: number;
  date: string;
  kind: string;
  amount: number;
  narration: string | null;
  instrument: string | null;
}

/** Splits an order's allocated bank rows into charges (BG commission, LC, processing …) and actual interest. */
export function splitBankCharges(rows: BankChargeRow[]): { charges: BankChargeRow[]; interest: BankChargeRow[]; chargesTotal: number; interestTotal: number } {
  const charges = rows.filter((r) => !isBankInterestKind(r.kind));
  const interest = rows.filter((r) => isBankInterestKind(r.kind));
  return { charges, interest, chargesTotal: r2(charges.reduce((a, r) => a + r.amount, 0)), interestTotal: r2(interest.reduce((a, r) => a + r.amount, 0)) };
}

/** Notional interest (INTEREST_PCT × days) still counted once actual interest is booked to the order: actual replaces the same amount (no double count). */
export function notionalAfterActual(notional: number, actual: number): number {
  return r2(Math.max(0, notional - Math.max(0, actual)));
}
