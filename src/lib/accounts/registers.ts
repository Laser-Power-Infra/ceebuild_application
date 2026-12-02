// Banking + statutory registers: expiry alerts, compliance calendar, due dates strip (pure).
import { addDays, dateIn, daysBetween } from './dates';

export const INSTRUMENT_KINDS = ['BG', 'PBG', 'ABG', 'LC_RECEIVED', 'LC_OPENED', 'BOE', 'BILL_DISCOUNT', 'MSME_VBD'] as const;
export const INSTRUMENT_LABEL: Record<string, string> = {
  BG: 'Bank guarantee',
  PBG: 'Performance BG',
  ABG: 'Advance BG',
  LC_RECEIVED: 'LC received (client)',
  LC_OPENED: 'LC opened (supplier)',
  BOE: 'Bill of exchange (BOE)',
  BILL_DISCOUNT: 'Bill discounting',
  MSME_VBD: 'MSME / vendor bill discounting',
};
export const INSTRUMENT_STATUSES = ['ACTIVE', 'PENDING', 'EXTENSION_PENDING', 'SUBMITTED', 'ACCEPTED', 'FUNDED', 'RELEASED', 'CLAIMED', 'CLOSED'] as const;
export const BOE_STATUSES = ['NOT_SUBMITTED', 'SUBMITTED', 'ACCEPTED', 'DISCREPANT', 'PAID'] as const;
export const CLOSED_STATUSES = new Set(['FUNDED', 'RELEASED', 'CLAIMED', 'CLOSED']);
export const BANK_ACCOUNT_KINDS = ['CURRENT', 'CC', 'OD', 'TERM_LOAN', 'WCDL'] as const;
export const CHARGE_KINDS = ['BG_COMMISSION', 'LC_CHARGES', 'BOE_DISCOUNT', 'DISCOUNT_INTEREST', 'PROCESSING', 'INTEREST', 'OTHER'] as const;
export const LICENCE_CATEGORIES = ['LICENCE', 'REGISTRATION', 'CERTIFICATION'] as const;
export const INSURANCE_KINDS = ['FIRE', 'STOCK', 'STOCK_GALVANISER', 'TRANSIT', 'WC_OWN', 'WC_CONTRACT', 'LIABILITY', 'VEHICLE', 'OTHER'] as const;
/** Licences / registrations the plant needs (agreed 01-12-2026) – listed as "not on file" until entered. */
export const REQUIRED_LICENCES = [
  'Factory licence',
  'Pollution CTO',
  'Fire NOC',
  'Contract labour registration',
  'Trade licence',
  'Weighing scale stamping',
  'Electrical / DG approval',
  'GST registration',
  'Udyam registration',
  'IEC',
  'PF registration',
  'ESI registration',
  'Professional tax registration',
];

/** Bank account names must not carry an account number (no 9+ digit run). */
export function looksLikeAccountNo(s: string | null | undefined): boolean {
  return /\d{9,}/.test(String(s ?? '').replace(/[\s-]/g, ''));
}

export type AlertLevel = 'EXPIRED' | 'MGMT' | 'D30' | 'D60' | 'D90' | 'OK' | 'NO_DATE';
/** Renewal alert for an expiry date: alerts at e.g. 90/60/30 days, management view at 15, red when expired. */
export function expiryAlert(expiry: string | null, today: string, alertDays: number[] = [90, 60, 30], mgmtDays = 15): { level: AlertLevel; daysLeft: number | null } {
  if (!expiry) return { level: 'NO_DATE', daysLeft: null };
  const left = daysBetween(today, expiry);
  if (left < 0) return { level: 'EXPIRED', daysLeft: left };
  if (left <= mgmtDays) return { level: 'MGMT', daysLeft: left };
  const sorted = [...alertDays].sort((a, b) => a - b);
  for (const d of sorted) if (left <= d) return { level: (d <= 30 ? 'D30' : d <= 60 ? 'D60' : 'D90') as AlertLevel, daysLeft: left };
  return { level: 'OK', daysLeft: left };
}
export const parseDaysList = (s: string | null | undefined, fallback = [90, 60, 30]) => {
  const xs = String(s ?? '').split(/[,; ]+/).map(Number).filter((n) => Number.isFinite(n) && n > 0);
  return xs.length ? xs : fallback;
};

export interface ComplianceItemLike {
  id: number;
  code: string;
  name: string;
  frequency: string;
  dueDay: number;
  dueMonths: string | null;
  owner?: string | null;
  estAmount?: number | null;
}
/** Due dates of a compliance item between from and to. Monthly returns are for the previous month (period = due month − 1). */
export function complianceDueDates(item: ComplianceItemLike, from: string, to: string): { period: string; due: string }[] {
  const out: { period: string; due: string }[] = [];
  const months = item.frequency === 'MONTHLY' ? null : String(item.dueMonths ?? '').split(',').map(Number).filter((m) => m >= 1 && m <= 12);
  let y = Number(from.slice(0, 4));
  let m = Number(from.slice(5, 7));
  for (let i = 0; i < 24; i++) {
    if (!months || months.includes(m)) {
      const due = dateIn(y, m, item.dueDay);
      if (due >= from && due <= to) {
        const pm = m === 1 ? 12 : m - 1;
        const py = m === 1 ? y - 1 : y;
        out.push({ period: item.frequency === 'MONTHLY' ? `${py}-${String(pm).padStart(2, '0')}` : `${y}-${String(m).padStart(2, '0')}`, due });
      }
    }
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
    if (dateIn(y, m, 1) > to) break;
  }
  return out;
}

export interface DueItem {
  date: string;
  kind: 'STATUTORY' | 'LICENCE' | 'INSURANCE' | 'BANK' | 'FOLLOW_UP' | 'PAYMENT_PLAN' | 'LOAN' | 'TO_BILL' | 'MSME' | 'STOCK_STATEMENT' | 'LIMIT_RENEWAL' | 'ITC04' | 'RECEIVABLE' | 'HOLD';
  title: string;
  /** What to do now (the trigger). */
  trigger: string;
  href: string;
  amount?: number | null;
  overdue: boolean;
  daysLeft: number;
  /** Forced chip colour (MSME bills are amber from day 40, before the usual 3-day window). */
  tone?: 'amber';
}
/** Sort + cut the due dates strip: overdue first, then by date, within `days`. */
export function dueStrip(items: DueItem[], today: string, days: number): DueItem[] {
  const limit = addDays(today, days);
  return items
    .filter((i) => i.overdue || i.date <= limit)
    .sort((a, b) => (a.overdue === b.overdue ? a.date.localeCompare(b.date) : a.overdue ? -1 : 1));
}
export const dueItem = (date: string, today: string, rest: Omit<DueItem, 'date' | 'overdue' | 'daysLeft'>): DueItem => ({ ...rest, date, overdue: date < today, daysLeft: daysBetween(today, date) });

/** Sum insured vs value at risk (stock / plant): under-insured when value > sum insured. */
export function sumInsuredCheck(sumInsured: number | null, valueAtRisk: number | null): { status: 'OK' | 'UNDER_INSURED' | 'NO_DATA'; shortBy: number | null; coverPct: number | null } {
  if (sumInsured === null || valueAtRisk === null || valueAtRisk <= 0) return { status: 'NO_DATA', shortBy: null, coverPct: null };
  const coverPct = Math.round((sumInsured / valueAtRisk) * 1000) / 10;
  return sumInsured >= valueAtRisk ? { status: 'OK', shortBy: 0, coverPct } : { status: 'UNDER_INSURED', shortBy: Math.round((valueAtRisk - sumInsured) * 100) / 100, coverPct };
}
/** A consignment over the transit policy's per-consignment limit. */
export const overTransitLimit = (consignmentValue: number, limit: number | null) => limit !== null && limit > 0 && consignmentValue > limit;
