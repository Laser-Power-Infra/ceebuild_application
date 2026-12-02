// Accounts – receivables / payables detail (Puja 01-12-2026, mail E). Pure; thresholds come from acc_settings.
//   Receivables: short-payment split of a bill (TDS, GST-TDS, retention, LD, debit notes, other) and the
//   unexplained remainder; collection follow-ups start 7 days before the due date (exec_settings REMINDER_DAYS).
//   Payables: MSME day-45 (amber from day 40), bills on hold, payment intimation text, advances.
//   Banking: stock statement (monthly) and limit renewal due items.
import { addDays, daysBetween } from './dates';

const r2 = (n: number) => Math.round(n * 100) / 100;

// ---------------------------------------------------------------- short-payment split
export interface ShortPayInput {
  billAmount: number;
  received: number;
  tds?: number | null;
  gstTds?: number | null;
  retention?: number | null;
  ld?: number | null;
  debitNote?: number | null;
  other?: number | null;
}
export interface ShortPayResult {
  short: number;
  explained: number;
  unexplained: number;
  status: 'PAID_FULL' | 'EXPLAINED' | 'UNEXPLAINED' | 'OVER_EXPLAINED' | 'OPEN';
  parts: { key: string; label: string; amount: number }[];
}
export const SHORT_PARTS: [keyof ShortPayInput, string][] = [
  ['tds', 'TDS (194C / 194Q / 51)'],
  ['gstTds', 'GST-TDS'],
  ['retention', 'Retention'],
  ['ld', 'LD'],
  ['debitNote', 'Debit notes'],
  ['other', 'Other'],
];
/**
 * Bill amount − received = short payment; the split explains it. Within `tolRs` = explained.
 * Nothing received yet = OPEN (not a short payment, just outstanding).
 */
export function shortPaySplit(x: ShortPayInput, tolRs: number): ShortPayResult {
  const parts = SHORT_PARTS.map(([k, label]) => ({ key: k, label, amount: r2(Number(x[k] ?? 0) || 0) })).filter((p) => p.amount !== 0);
  const explained = r2(parts.reduce((a, p) => a + p.amount, 0));
  const short = r2(x.billAmount - x.received);
  const unexplained = r2(short - explained);
  let status: ShortPayResult['status'];
  if (x.received <= 0 && explained === 0) status = 'OPEN';
  else if (Math.abs(short) <= tolRs && explained === 0) status = 'PAID_FULL';
  else if (Math.abs(unexplained) <= tolRs) status = 'EXPLAINED';
  else if (unexplained < 0) status = 'OVER_EXPLAINED';
  else status = 'UNEXPLAINED';
  return { short, explained, unexplained, status, parts };
}
export const SHORT_STATUS_LABEL: Record<ShortPayResult['status'], string> = {
  PAID_FULL: 'Paid in full',
  EXPLAINED: 'Short payment explained',
  UNEXPLAINED: 'Short payment – not explained',
  OVER_EXPLAINED: 'Split more than the short payment',
  OPEN: 'Not received yet',
};

// ---------------------------------------------------------------- MSME day-45
export type MsmeLevel = 'OK' | 'AMBER' | 'DUE_TODAY' | 'OVERDUE';
/** MSME (micro / small) bill: pay within `payDays` (45) of the bill / acceptance date; amber from `amberDay` (40). */
export function msmeStatus(billDate: string, today: string, payDays: number, amberDay: number): { day: number; dueDate: string; level: MsmeLevel; daysLeft: number } {
  const day = daysBetween(billDate, today);
  const dueDate = addDays(billDate, payDays);
  const daysLeft = daysBetween(today, dueDate);
  const level: MsmeLevel = daysLeft < 0 ? 'OVERDUE' : daysLeft === 0 ? 'DUE_TODAY' : day >= amberDay ? 'AMBER' : 'OK';
  return { day, dueDate, level, daysLeft };
}
/** Micro and small enterprises get the 45-day rule (MSMED Act s.15 / 43B(h)); medium does not. */
export const msmeCovered = (category: string | null | undefined) => !category || /MICRO|SMALL/i.test(category);

// ---------------------------------------------------------------- payment intimation
export function intimationText(x: { party: string; amount: number; paidOn: string; payRef: string | null; bills: string[]; company?: string }): string {
  const dmy = (d: string) => `${d.slice(8, 10)}-${d.slice(5, 7)}-${d.slice(0, 4)}`;
  return [
    `Dear ${x.party},`,
    ``,
    `We have released a payment of Rs ${Math.round(x.amount).toLocaleString('en-IN')} on ${dmy(x.paidOn)}${x.payRef ? ` (ref. ${x.payRef})` : ''}.`,
    x.bills.length ? `Against bill(s): ${x.bills.join(', ')}.` : `This is an on-account payment.`,
    `Kindly acknowledge and confirm the balance in your books.`,
    ``,
    `Regards,`,
    `Accounts – ${x.company ?? 'Ceebuild Company (P) Ltd.'}`,
  ].join('\n');
}

// ---------------------------------------------------------------- advances
export function advanceBalance(a: { amount: number; adjusted: number }): { balance: number; status: 'OPEN' | 'ADJUSTED' | 'OVER_ADJUSTED' } {
  const balance = r2(a.amount - a.adjusted);
  return { balance, status: balance > 0.5 ? 'OPEN' : balance < -0.5 ? 'OVER_ADJUSTED' : 'ADJUSTED' };
}

// ---------------------------------------------------------------- banking: stock statement / limit renewal
/** Monthly stock statement for each CC / OD account: period = previous month, due on `day` of the month. */
export function stockStatementDues(today: string, day: number, monthsBack = 2): { period: string; dueDate: string }[] {
  const out: { period: string; dueDate: string }[] = [];
  const [y, m] = [Number(today.slice(0, 4)), Number(today.slice(5, 7))];
  for (let k = -monthsBack; k <= 1; k++) {
    const d = new Date(Date.UTC(y, m - 1 + k, 1));
    const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    const dueDate = `${d.toISOString().slice(0, 8)}${String(Math.min(day, last)).padStart(2, '0')}`;
    const prev = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1));
    out.push({ period: prev.toISOString().slice(0, 7), dueDate });
  }
  return out;
}
export const isStatementAccount = (kind: string) => ['CC', 'OD', 'WCDL'].includes(kind.toUpperCase());

// ---------------------------------------------------------------- reminder days
/** Reminder 3 days before and on the date (acc_settings ACC_REMINDER_DAYS_BEFORE "3,0"): is today one of them? */
export function reminderToday(dueDate: string, today: string, daysBefore: number[]): boolean {
  const left = daysBetween(today, dueDate);
  return daysBefore.includes(left) || left < 0;
}
