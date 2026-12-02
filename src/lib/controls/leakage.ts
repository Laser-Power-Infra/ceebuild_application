// Leakage and control checks (spec 7D, agreed 01-12-2026): variance flags against configurable
// tolerances (`leakage_tolerances`), reason due in N working days, monthly cycle-count pick, summary for MIS.
// Pure: no DB.
import { addWorkingDays } from '@/lib/cockpit/forecast';

export const LEAKAGE_CODES = [
  'RM_YIELD',
  'SCRAP_WEIGHT',
  'SCRAP_RATE',
  'ZINC_VS_NORM',
  'GALV_OUT_IN',
  'WEIGHBRIDGE',
  'CONTRACTOR_BILL',
  'PO_RATE_VS_LAST',
  'FREIGHT_VS_MASTER',
  'CONSUMABLES_PER_MT',
  'DIESEL',
  'CYCLE_COUNT',
] as const;
export type LeakageCode = (typeof LEAKAGE_CODES)[number];
export const isLeakageCode = (c: unknown): c is LeakageCode => typeof c === 'string' && (LEAKAGE_CODES as readonly string[]).includes(c);

export interface Tolerance {
  code: string;
  label: string;
  /** null = not set: nothing is flagged. */
  threshold: number | null;
  /** '%' = relative to expected, 'pp' = percentage points (actual and expected are both %). */
  unit: string;
  /** OVER = actual above expected, UNDER = below, ABS = either side. */
  compare: string;
  active: boolean;
}

export interface Variance {
  /** Signed: % of expected (unit %) or difference in points (unit pp). */
  variance: number;
  flagged: boolean;
  text: string;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Variance of `actual` against `expected` and whether it is outside the tolerance. */
export function evaluateVariance(tol: Tolerance, actual: number, expected: number): Variance | null {
  if (!Number.isFinite(actual) || !Number.isFinite(expected)) return null;
  let v: number;
  if (tol.unit === 'pp') v = actual - expected;
  else {
    if (expected === 0) v = actual === 0 ? 0 : actual > 0 ? 100 : -100;
    else v = ((actual - expected) / Math.abs(expected)) * 100;
  }
  v = r2(v);
  const t = tol.threshold;
  let flagged = false;
  if (tol.active && t !== null) {
    if (tol.compare === 'OVER') flagged = v > t;
    else if (tol.compare === 'UNDER') flagged = v < -t;
    else flagged = Math.abs(v) > t;
  }
  const unit = tol.unit === 'pp' ? ' pts' : '%';
  const sign = v > 0 ? '+' : '';
  return { variance: v, flagged, text: `${tol.label}: actual ${r2(actual)} vs expected ${r2(expected)} (${sign}${v}${unit}; tolerance ${t === null ? 'not set' : `${tol.compare === 'ABS' ? '±' : tol.compare === 'UNDER' ? '-' : '+'}${t}${unit}`})` };
}

/** Reason due date: `wd` working days after the flag date. */
export const reasonDue = (flagYmd: string, wd: number, workDaysPerWeek = 6) => addWorkingDays(flagYmd, wd, workDaysPerWeek);

export type FlagStatus = 'OPEN' | 'EXPLAINED' | 'CLOSED' | 'ESCALATED';
/** Open flag past its reason date without a reason = overdue (shown red, escalation candidate). */
export function flagOverdue(f: { status: string; reasonDue: string | null; reason: string | null }, today: string): boolean {
  return f.status === 'OPEN' && !f.reason && !!f.reasonDue && f.reasonDue < today;
}

/** Deterministic pseudo-random pick of `n` ids for the month's cycle count (same month = same pick). */
export function pickCycleCountItems(ids: number[], n: number, month: string): number[] {
  let seed = 0;
  for (const ch of month) seed = (seed * 31 + ch.charCodeAt(0)) >>> 0;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const arr = [...new Set(ids)].sort((a, b) => a - b);
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr.slice(0, Math.max(0, n));
}

export interface FlagLite {
  checkCode: string;
  status: string;
  partyName: string | null;
  createdAt: string;
  reason: string | null;
  reasonDue: string | null;
}

export interface LeakageSummary {
  period: string;
  total: number;
  open: number;
  overdue: number;
  closed: number;
  escalated: number;
  byCheck: { code: string; count: number; open: number }[];
  /** Parties with 2+ flags in the period (feeds vendor / contractor rating). */
  repeatParties: { party: string; count: number }[];
}

/** Leakage summary for the MIS (month yyyy-mm). */
export function leakageSummary(flags: FlagLite[], month: string, today: string): LeakageSummary {
  const inM = flags.filter((f) => f.createdAt.slice(0, 7) === month);
  const by = new Map<string, { count: number; open: number }>();
  const parties = new Map<string, number>();
  for (const f of inM) {
    const x = by.get(f.checkCode) ?? { count: 0, open: 0 };
    x.count++;
    if (f.status === 'OPEN' || f.status === 'EXPLAINED') x.open++;
    by.set(f.checkCode, x);
    if (f.partyName) parties.set(f.partyName, (parties.get(f.partyName) ?? 0) + 1);
  }
  return {
    period: month,
    total: inM.length,
    open: inM.filter((f) => f.status === 'OPEN' || f.status === 'EXPLAINED').length,
    overdue: inM.filter((f) => flagOverdue(f, today)).length,
    closed: inM.filter((f) => f.status === 'CLOSED').length,
    escalated: inM.filter((f) => f.status === 'ESCALATED').length,
    byCheck: [...by.entries()].map(([code, x]) => ({ code, ...x })).sort((a, b) => b.count - a.count),
    repeatParties: [...parties.entries()].filter(([, c]) => c >= 2).map(([party, count]) => ({ party, count })).sort((a, b) => b.count - a.count),
  };
}
