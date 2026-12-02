/**
 * Purchase extras (Puja's accounts / purchase mail, GAPS WP7): vendor rating A–D (D = on hold),
 * acceptance rules per category with vendor-specific limits, committed / revised dates from the vendor
 * acknowledgement, emergency and small cash purchases, monthly purchase MIS and the filter for AI
 * vendor suggestions. Pure module – every threshold comes in as an argument (settings tables).
 */

// ------------------------------------------------------------------ settings
/** Defaults used only while the exec_settings rows are missing (the migration seeds the same values). */
export const PURCHASE_EXTRA_DEFAULTS: Record<string, string> = {
  VENDOR_GRADE_A_MIN: '85',
  VENDOR_GRADE_B_MIN: '70',
  VENDOR_GRADE_C_MIN: '50',
  VENDOR_RATING_WEIGHTS: 'ontime:25,qty:15,dims:15,tc:15,quality:20,price:10',
  DELIVERY_RISK_DAYS: '3',
  SMALL_CASH_MAX_RS: '5000',
  EMERGENCY_APPROVAL_HOURS: '24',
  VENDOR_SUGGEST_MAX: '5',
};

export const extraNum = (s: Record<string, string>, key: string): number => {
  const v = Number(s[key] ?? PURCHASE_EXTRA_DEFAULTS[key]);
  return Number.isFinite(v) ? v : Number(PURCHASE_EXTRA_DEFAULTS[key] ?? 0);
};

// ------------------------------------------------------------------ vendor rating A–D
export const RATING_FACTORS = ['ontime', 'qty', 'dims', 'tc', 'quality', 'price'] as const;
export type RatingFactor = (typeof RATING_FACTORS)[number];
export const RATING_FACTOR_LABEL: Record<RatingFactor, string> = {
  ontime: 'On-time',
  qty: 'Quantity',
  dims: 'Dimensions',
  tc: 'TC',
  quality: 'Quality in use',
  price: 'Price',
};
export type Grade = 'A' | 'B' | 'C' | 'D';

/** "ontime:25,qty:15,…" → weights (unknown keys ignored, missing = 0). */
export function parseWeights(text: string): Record<RatingFactor, number> {
  const out = Object.fromEntries(RATING_FACTORS.map((f) => [f, 0])) as Record<RatingFactor, number>;
  for (const part of String(text ?? '').split(',')) {
    const [k, v] = part.split(':').map((x) => x.trim().toLowerCase());
    if ((RATING_FACTORS as readonly string[]).includes(k) && Number.isFinite(Number(v)) && Number(v) >= 0) out[k as RatingFactor] = Number(v);
  }
  return out;
}

/**
 * Score 0–100 from factor scores 0–100 (null = not rated, its weight drops out) → grade:
 * A ≥ aMin, B ≥ bMin, C ≥ cMin, else D. D puts the vendor on hold.
 */
export function vendorGrade(scores: Partial<Record<RatingFactor, number | null>>, weights: Record<RatingFactor, number>, cut: { a: number; b: number; c: number }): { score: number | null; grade: Grade | null; hold: boolean } {
  let w = 0;
  let s = 0;
  for (const f of RATING_FACTORS) {
    const v = scores[f];
    if (v === null || v === undefined || !Number.isFinite(v)) continue;
    const x = Math.max(0, Math.min(100, v));
    w += weights[f];
    s += weights[f] * x;
  }
  if (!w) return { score: null, grade: null, hold: false };
  const score = Math.round(s / w);
  const grade: Grade = score >= cut.a ? 'A' : score >= cut.b ? 'B' : score >= cut.c ? 'C' : 'D';
  return { score, grade, hold: grade === 'D' };
}

// ------------------------------------------------------------------ acceptance rules
export interface AcceptanceRule {
  id: number | null;
  category: string;
  partyId: number | null;
  /** Max excess quantity / weight over the PO, % (RM default +2 %). */
  excessPctMax: number | null;
  /** Max short quantity, % (null = not checked). */
  shortPctMax: number | null;
  /** Plus allowance on length, mm (vendor-specific). */
  lengthAllowMm: number | null;
  /** IS weight tolerance (actual vs standard weight), ±%. */
  weightTolPct: number | null;
  tcMandatory: boolean;
  /** Invoice rate must equal the PO rate. */
  ratePerPo: boolean;
}

/** Vendor-specific rule of the category first, else the category default, else null. Each empty vendor field falls back to the default. */
export function resolveRule(rules: AcceptanceRule[], category: string, partyId: number | null): AcceptanceRule | null {
  const cat = category.toUpperCase();
  const def = rules.find((r) => r.category.toUpperCase() === cat && r.partyId === null) ?? null;
  const own = partyId ? rules.find((r) => r.category.toUpperCase() === cat && r.partyId === partyId) ?? null : null;
  if (!own) return def;
  if (!def) return own;
  return {
    ...def,
    id: own.id,
    partyId: own.partyId,
    excessPctMax: own.excessPctMax ?? def.excessPctMax,
    shortPctMax: own.shortPctMax ?? def.shortPctMax,
    lengthAllowMm: own.lengthAllowMm ?? def.lengthAllowMm,
    weightTolPct: own.weightTolPct ?? def.weightTolPct,
    tcMandatory: own.tcMandatory,
    ratePerPo: own.ratePerPo,
  };
}

export interface ReceiptFacts {
  orderedQty: number | null;
  receivedQty: number | null;
  /** Measured minus ordered length, mm (RM). */
  lengthDevMm?: number | null;
  /** Actual weight vs standard (IS) weight, % (+ heavier / − lighter). */
  weightDevPct?: number | null;
  tcReceived?: boolean | null;
  poRate?: number | null;
  invoiceRate?: number | null;
}

/** Failed acceptance checks (empty = accepted). */
export function checkAcceptance(rule: AcceptanceRule | null, f: ReceiptFacts): string[] {
  if (!rule) return [];
  const out: string[] = [];
  if (f.orderedQty && f.receivedQty !== null && f.receivedQty !== undefined) {
    const dev = ((f.receivedQty - f.orderedQty) / f.orderedQty) * 100;
    if (rule.excessPctMax !== null && dev > rule.excessPctMax + 1e-9) out.push(`Excess ${dev.toFixed(1)} % over the PO (limit +${rule.excessPctMax} %)`);
    if (rule.shortPctMax !== null && -dev > rule.shortPctMax + 1e-9) out.push(`Short ${(-dev).toFixed(1)} % against the PO (limit −${rule.shortPctMax} %)`);
  }
  if (f.lengthDevMm !== null && f.lengthDevMm !== undefined) {
    if (f.lengthDevMm < 0) out.push(`Length ${f.lengthDevMm} mm below ordered`);
    else if (rule.lengthAllowMm !== null && f.lengthDevMm > rule.lengthAllowMm) out.push(`Length +${f.lengthDevMm} mm over the allowance (+${rule.lengthAllowMm} mm)`);
  }
  if (rule.weightTolPct !== null && f.weightDevPct !== null && f.weightDevPct !== undefined && Math.abs(f.weightDevPct) > rule.weightTolPct + 1e-9)
    out.push(`Weight ${f.weightDevPct > 0 ? '+' : ''}${f.weightDevPct.toFixed(1)} % vs IS weight (tolerance ±${rule.weightTolPct} %)`);
  if (rule.tcMandatory && f.tcReceived === false) out.push('TC not received (mandatory)');
  if (rule.ratePerPo && f.poRate && f.invoiceRate && Math.abs(f.invoiceRate - f.poRate) > 0.005) out.push(`Invoice rate ${f.invoiceRate} ≠ PO rate ${f.poRate}`);
  return out;
}

// ------------------------------------------------------------------ vendor acknowledgement dates
export interface AckRow {
  committedDate: string | null;
  revisedDate: string | null;
  createdAt: string;
}

/** Latest committed / revised date from the acknowledgements (newest row first wins: revised, else committed). */
export function ackDates(acks: AckRow[]): { committed: string | null; revised: string | null; revisions: number } {
  const sorted = [...acks].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  let committed: string | null = null;
  let revised: string | null = null;
  let revisions = 0;
  for (const a of sorted) {
    if (a.committedDate && !committed) committed = a.committedDate;
    if (a.revisedDate) {
      revised = a.revisedDate;
      revisions++;
    }
  }
  return { committed, revised, revisions };
}

export type DeliveryRisk = 'RECEIVED' | 'LATE' | 'AT_RISK' | 'SLIPPED' | 'OK' | 'NO_DATE';

/**
 * Delivery risk of an open PO: due = revised, else committed, else promised (required).
 * LATE = due passed; SLIPPED = due after the required date; AT_RISK = due within riskDays and no
 * acknowledgement, or due after the date the order needs it.
 */
export function deliveryRisk(p: { required: string | null; committed: string | null; revised: string | null; received: string | null; neededBy?: string | null }, today: string, riskDays: number): { due: string | null; risk: DeliveryRisk; slipDays: number } {
  if (p.received) return { due: p.revised ?? p.committed ?? p.required, risk: 'RECEIVED', slipDays: 0 };
  const due = p.revised ?? p.committed ?? p.required;
  if (!due) return { due: null, risk: 'NO_DATE', slipDays: 0 };
  const days = (a: string, b: string) => Math.round((Date.parse(a) - Date.parse(b)) / 86_400_000);
  const slip = p.required ? Math.max(0, days(due, p.required)) : 0;
  if (due < today) return { due, risk: 'LATE', slipDays: slip };
  if (p.neededBy && due > p.neededBy) return { due, risk: 'AT_RISK', slipDays: slip };
  if (slip > 0) return { due, risk: 'SLIPPED', slipDays: slip };
  if (!p.committed && !p.revised && days(due, today) <= riskDays) return { due, risk: 'AT_RISK', slipDays: 0 };
  return { due, risk: 'OK', slipDays: 0 };
}

// ------------------------------------------------------------------ emergency / small cash purchase
export const CASH_BUY_KINDS = ['EMERGENCY', 'SMALL_CASH'] as const;
export type CashBuyKind = (typeof CASH_BUY_KINDS)[number];

export interface CashBuyIn {
  kind: string;
  items: string;
  amount: number | null;
  reason: string;
  billFileKey: string | null;
}

/** Problems that stop saving an emergency / small cash purchase. */
export function cashBuyProblems(b: CashBuyIn, limits: { smallCashMaxRs: number }): string[] {
  const out: string[] = [];
  if (!(CASH_BUY_KINDS as readonly string[]).includes(b.kind)) out.push('Choose emergency or small cash purchase');
  if (!b.items.trim()) out.push('Give the items');
  if (!b.amount || b.amount <= 0) out.push('Give the amount');
  if (b.kind === 'EMERGENCY' && !b.reason.trim()) out.push('Give the reason for the emergency purchase');
  if (b.kind === 'SMALL_CASH') {
    if (!b.billFileKey) out.push('Attach the bill photo');
    if (b.amount && b.amount > limits.smallCashMaxRs) out.push(`Small cash purchase is up to Rs ${limits.smallCashMaxRs.toLocaleString('en-IN')} – use a PO (or the emergency route)`);
  }
  return out;
}

/** Emergency purchase awaiting Puja's post-facto approval longer than the allowed hours. */
export const emergencyOverdue = (b: { kind: string; status: string; createdAt: string }, now: Date, hours: number) =>
  b.kind === 'EMERGENCY' && b.status === 'PENDING' && now.getTime() - Date.parse(b.createdAt) > hours * 3_600_000;

// ------------------------------------------------------------------ monthly purchase MIS
export interface MisPo {
  category: string;
  vendorName: string;
  value: number | null;
  status: string;
  createdAt: string;
  approvedAt: string | null;
  promisedDate: string | null;
  receivedDate: string | null;
  rejectedPct: number | null;
}
export interface MisCash {
  kind: string;
  amount: number;
  status: string;
  buyDate: string;
}
export interface PurchaseMis {
  month: string;
  posProposed: number;
  posApproved: number;
  posRejected: number;
  approvedValue: number;
  received: number;
  receivedOnTime: number;
  onTimePct: number | null;
  avgRejectionPct: number | null;
  avgApprovalHours: number | null;
  byCategory: { category: string; pos: number; value: number }[];
  topVendors: { vendor: string; pos: number; value: number }[];
  emergency: { count: number; amount: number };
  smallCash: { count: number; amount: number };
}

const inMonth = (d: string | null, month: string) => !!d && d.slice(0, 7) === month;

/** Purchase MIS for one month (yyyy-mm): proposals by creation month, receipts by received month. */
export function purchaseMis(pos: MisPo[], cash: MisCash[], month: string, lateDays: number): PurchaseMis {
  const created = pos.filter((p) => inMonth(p.createdAt, month) && p.status !== 'CANCELLED');
  const approved = created.filter((p) => p.status === 'APPROVED' || p.status === 'RECEIVED');
  const rec = pos.filter((p) => inMonth(p.receivedDate, month));
  const onTime = rec.filter((p) => p.promisedDate && Date.parse(p.receivedDate!) <= Date.parse(p.promisedDate) + lateDays * 86_400_000).length;
  const timed = rec.filter((p) => p.promisedDate).length;
  const rej = rec.filter((p) => p.rejectedPct !== null).map((p) => p.rejectedPct as number);
  const hrs = approved.filter((p) => p.approvedAt).map((p) => (Date.parse(p.approvedAt!) - Date.parse(p.createdAt)) / 3_600_000);
  const group = (key: (p: MisPo) => string) => {
    const m = new Map<string, { pos: number; value: number }>();
    for (const p of approved) {
      const k = key(p);
      const v = m.get(k) ?? { pos: 0, value: 0 };
      v.pos++;
      v.value += p.value ?? 0;
      m.set(k, v);
    }
    return [...m.entries()].sort((a, b) => b[1].value - a[1].value);
  };
  const cm = cash.filter((c) => inMonth(c.buyDate, month) && c.status !== 'REJECTED');
  const sum = (k: string) => ({ count: cm.filter((c) => c.kind === k).length, amount: Math.round(cm.filter((c) => c.kind === k).reduce((s, c) => s + c.amount, 0)) });
  return {
    month,
    posProposed: created.length,
    posApproved: approved.length,
    posRejected: created.filter((p) => p.status === 'REJECTED').length,
    approvedValue: Math.round(approved.reduce((s, p) => s + (p.value ?? 0), 0)),
    received: rec.length,
    receivedOnTime: onTime,
    onTimePct: timed ? Math.round((onTime / timed) * 100) : null,
    avgRejectionPct: rej.length ? Math.round((rej.reduce((a, b) => a + b, 0) / rej.length) * 10) / 10 : null,
    avgApprovalHours: hrs.length ? Math.round((hrs.reduce((a, b) => a + b, 0) / hrs.length) * 10) / 10 : null,
    byCategory: group((p) => p.category).map(([category, v]) => ({ category, ...v, value: Math.round(v.value) })),
    topVendors: group((p) => p.vendorName.toUpperCase())
      .slice(0, 10)
      .map(([vendor, v]) => ({ vendor, ...v, value: Math.round(v.value) })),
    emergency: sum('EMERGENCY'),
    smallCash: sum('SMALL_CASH'),
  };
}

// ------------------------------------------------------------------ AI vendor suggestions
export interface RawSuggestion {
  name?: unknown;
  city?: unknown;
  state?: unknown;
  gstin?: unknown;
  millAuthorised?: unknown;
  sourceUrl?: unknown;
  reason?: unknown;
}
export interface VendorSuggestion {
  name: string;
  city: string | null;
  state: string | null;
  gstin: string | null;
  gstinOk: boolean;
  millAuthorised: boolean | null;
  sourceUrl: string | null;
  reason: string | null;
}

const s = (v: unknown, n: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, n) : null);
export const nameKey = (n: string) => n.toUpperCase().replace(/\b(M\/S|PVT|PRIVATE|LTD|LIMITED|LLP|CO|COMPANY|AND|&)\b/g, '').replace(/[^A-Z0-9]/g, '');

/**
 * Clean the AI's list: drop vendors already in the master, excluded vendors (never suggested), names
 * without a source, duplicates; GSTIN checked by format + checksum (an invalid GSTIN is dropped to null
 * and marked); RM vendors must be mill-authorised. At most `max` rows.
 */
export function cleanSuggestions(raw: unknown, o: { category: string; existingKeys: Set<string>; excludedKeys: Set<string>; excludedGstins: Set<string>; max: number; gstinOk: (g: string) => boolean }): VendorSuggestion[] {
  const list = Array.isArray(raw) ? (raw as RawSuggestion[]) : [];
  const seen = new Set<string>();
  const out: VendorSuggestion[] = [];
  for (const r of list) {
    const name = s(r?.name, 160);
    if (!name) continue;
    const key = nameKey(name);
    if (!key || seen.has(key) || o.existingKeys.has(key) || o.excludedKeys.has(key)) continue;
    const g = s(r.gstin, 20)?.toUpperCase().replace(/\s/g, '') ?? null;
    if (g && o.excludedGstins.has(g)) continue;
    const mill = typeof r.millAuthorised === 'boolean' ? r.millAuthorised : null;
    if (o.category === 'RM' && mill !== true) continue;
    const ok = !!g && o.gstinOk(g);
    seen.add(key);
    out.push({ name, city: s(r.city, 80), state: s(r.state, 60), gstin: ok ? g : null, gstinOk: ok, millAuthorised: mill, sourceUrl: s(r.sourceUrl, 400), reason: s(r.reason, 400) });
    if (out.length >= o.max) break;
  }
  return out;
}
