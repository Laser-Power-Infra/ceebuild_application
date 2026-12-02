/**
 * LD exposure and client credit control (spec 7D, agreed 01-12-2026). Pure module.
 *  - LD exposure: live, from the cockpit forecast vs the contract date, the LD terms read at contract
 *    review; DELAYED (to management) when the forecast delay is at least DELAYED_DAYS (15).
 *  - Client credit: credit limit, actual payment days, A/B/C rating; checks at offer, order acceptance
 *    (over limit -> Puja, backup Deepakji) and dispatch (dues older than 60 days -> hold for approval,
 *    the invoice is still prepared); collection reminders day 0 / 7 / 15 / 30, escalation 30 / 60.
 */

const DAY = 86_400_000;
const t = (d: string) => Date.parse(`${d.slice(0, 10)}T00:00:00Z`);
export const daysFrom = (from: string, to: string) => Math.round((t(to) - t(from)) / DAY);
export const addDaysYmd = (d: string, n: number) => new Date(t(d) + n * DAY).toISOString().slice(0, 10);
const r2 = (n: number) => Math.round(n * 100) / 100;

// ------------------------------------------------------------------ LD
export type DelayStatus = 'ON_TIME' | 'AT_RISK' | 'DELAYED' | 'NO_DATE';
export const DELAY_LABEL: Record<DelayStatus, string> = { ON_TIME: 'On time', AT_RISK: 'Forecast after due date', DELAYED: 'DELAYED', NO_DATE: 'No contract date' };

export interface LdInput {
  dueDate: string | null;
  forecastDate: string | null;
  contractValue: number | null;
  /** Value not yet delivered (for "undelivered portion" clauses); null = use the contract value. */
  undeliveredValue: number | null;
  ratePctWeek: number | null;
  maxPct: number | null;
  basis: 'UNDELIVERED' | 'CONTRACT';
  /** Days of client-caused delay logged (excluded from the delay). */
  clientDays?: number;
  delayedDays: number;
}

export interface LdExposure {
  status: DelayStatus;
  delayDays: number;
  netDelayDays: number;
  weeks: number;
  pct: number | null;
  base: number | null;
  amount: number | null;
  note: string;
}

export function ldExposure(i: LdInput): LdExposure {
  if (!i.dueDate || !i.forecastDate) return { status: 'NO_DATE', delayDays: 0, netDelayDays: 0, weeks: 0, pct: null, base: null, amount: null, note: !i.dueDate ? 'No contract / completion date' : 'No forecast' };
  const delayDays = Math.max(0, daysFrom(i.dueDate, i.forecastDate));
  const netDelayDays = Math.max(0, delayDays - Math.max(0, i.clientDays ?? 0));
  const status: DelayStatus = delayDays <= 0 ? 'ON_TIME' : delayDays >= i.delayedDays ? 'DELAYED' : 'AT_RISK';
  const weeks = Math.ceil(netDelayDays / 7);
  if (i.ratePctWeek === null) return { status, delayDays, netDelayDays, weeks, pct: null, base: null, amount: null, note: 'LD rate not known – set it in order set-up' };
  const pctRaw = i.ratePctWeek * weeks;
  const pct = i.maxPct === null ? pctRaw : Math.min(pctRaw, i.maxPct);
  const base = i.basis === 'UNDELIVERED' && i.undeliveredValue !== null ? i.undeliveredValue : i.contractValue;
  const amount = base === null ? null : r2((base * pct) / 100);
  return { status, delayDays, netDelayDays, weeks, pct: r2(pct), base, amount, note: `${i.ratePctWeek}%/week × ${weeks} wk${i.maxPct !== null ? `, cap ${i.maxPct}%` : ''} on ${i.basis === 'UNDELIVERED' ? 'undelivered value' : 'contract value'}` };
}

export interface ExtensionLetterInput {
  poNumber: string;
  poDate: string | null;
  client: string;
  dueDate: string | null;
  proposedDate: string;
  reasons: { date: string; reason: string; clientCaused: boolean; days: number | null; evidence: string | null }[];
}

/** Draft of the extension-of-time request, built from the logged delay reasons (client-caused first). */
export function extensionLetterText(i: ExtensionLetterInput): string {
  const dmy = (d: string | null) => (d ? `${d.slice(8, 10)}-${d.slice(5, 7)}-${d.slice(0, 4)}` : '–');
  const client = i.reasons.filter((r) => r.clientCaused);
  const other = i.reasons.filter((r) => !r.clientCaused);
  const lines = [
    `Sub: Request for extension of delivery period – PO ${i.poNumber}${i.poDate ? ` dated ${dmy(i.poDate)}` : ''}`,
    '',
    `Dear Sir / Madam,`,
    '',
    `With reference to the above order, the contractual completion date is ${dmy(i.dueDate)}. We request you to kindly extend the delivery period up to ${dmy(i.proposedDate)} without levy of liquidated damages, for the following reasons:`,
    '',
    ...client.map((r, n) => `${n + 1}. ${dmy(r.date)}: ${r.reason}${r.days ? ` (${r.days} days)` : ''}${r.evidence ? ` – ref. ${r.evidence}` : ''}`),
    ...other.map((r, n) => `${client.length + n + 1}. ${dmy(r.date)}: ${r.reason}${r.days ? ` (${r.days} days)` : ''}`),
    '',
    client.length
      ? `The delays at serial 1${client.length > 1 ? `–${client.length}` : ''} were on account of your side (approvals / clearances / instructions) and are not attributable to us.`
      : '',
    'We assure you of our best efforts to complete the supply at the earliest.',
    '',
    'Thanking you,',
    'For Ceebuild Company',
  ];
  return lines.filter((l, n, a) => !(l === '' && a[n - 1] === '')).join('\n');
}

// ------------------------------------------------------------------ credit
export type Rating = 'A' | 'B' | 'C';
export const isRating = (v: unknown): v is Rating => v === 'A' || v === 'B' || v === 'C';

/** Amount-weighted average days from invoice date to receipt (collections allocated to invoices). */
export function actualPaymentDays(pairs: { invoiceDate: string; receiptDate: string; amount: number }[]): number | null {
  let w = 0;
  let s = 0;
  for (const p of pairs) {
    if (!(p.amount > 0)) continue;
    w += p.amount;
    s += p.amount * Math.max(0, daysFrom(p.invoiceDate, p.receiptDate));
  }
  return w > 0 ? Math.round(s / w) : null;
}

export function ratingFor(days: number | null, aMax: number, bMax: number, override?: string | null): Rating | null {
  if (isRating(override)) return override;
  if (days === null) return null;
  return days <= aMax ? 'A' : days <= bMax ? 'B' : 'C';
}

/** Proposed credit limit: average monthly billing over the period × months (rounded up to Rs 1 lakh). */
export function proposeCreditLimit(billedTotal: number, monthsOfHistory: number, months: number): number | null {
  if (!(billedTotal > 0) || !(monthsOfHistory > 0)) return null;
  const v = (billedTotal / monthsOfHistory) * months;
  return Math.ceil(v / 100000) * 100000;
}

export const CREDIT_STAGES = ['OFFER', 'ACCEPTANCE', 'DISPATCH'] as const;
export type CreditStage = (typeof CREDIT_STAGES)[number];
export const isCreditStage = (v: unknown): v is CreditStage => typeof v === 'string' && (CREDIT_STAGES as readonly string[]).includes(v);

export interface CreditCheckInput {
  stage: CreditStage;
  amount: number;
  outstanding: number;
  /** Dues older than the dispatch-hold days (DISPATCH_DUES_HOLD_DAYS). */
  overdueOld: number;
  holdDays: number;
  creditLimit: number | null;
  rating: Rating | null;
  backupApprover: string;
}

export interface CreditCheckResult {
  result: 'OK' | 'HOLD';
  reasons: string[];
  approver: string | null;
}

export function creditCheck(i: CreditCheckInput): CreditCheckResult {
  const reasons: string[] = [];
  const fmt = (n: number) => `Rs ${Math.round(n).toLocaleString('en-IN')}`;
  const over = i.creditLimit !== null && i.outstanding + i.amount > i.creditLimit;
  if (i.stage === 'OFFER' || i.stage === 'ACCEPTANCE') {
    if (i.creditLimit === null) reasons.push('No credit limit set (pending input – app proposes one from billing history).');
    if (over) reasons.push(`Outstanding ${fmt(i.outstanding)} + this ${fmt(i.amount)} exceeds the credit limit ${fmt(i.creditLimit!)}.`);
    if (i.rating === 'C') reasons.push('Client rating C (slow payer).');
    const hold = over || i.rating === 'C';
    return { result: hold ? 'HOLD' : 'OK', reasons, approver: hold ? (i.stage === 'ACCEPTANCE' ? `Puja (backup ${i.backupApprover})` : 'Puja') : null };
  }
  if (i.overdueOld > 0) reasons.push(`Dues older than ${i.holdDays} days: ${fmt(i.overdueOld)} – dispatch held for approval (invoice still prepared).`);
  if (over) reasons.push(`Over credit limit after this dispatch (${fmt(i.outstanding + i.amount)} vs ${fmt(i.creditLimit!)}).`);
  const hold = i.overdueOld > 0;
  return { result: hold ? 'HOLD' : 'OK', reasons, approver: hold ? 'Puja' : null };
}

// ------------------------------------------------------------------ collection reminders
export interface ReminderStage {
  stage: string;
  dueOn: string;
  escalateTo: string | null;
}

/** Parses "-7,0,7,15,30" (negative = days before the due date, Puja 01-12-2026: follow-up at -7 days). */
export const parseDays = (s: string | null | undefined): number[] =>
  String(s ?? '')
    .split(/[,\s]+/)
    .map(Number)
    .filter((n) => Number.isInteger(n) && n >= -60)
    .sort((a, b) => a - b);

/** Reminder stages of an unpaid invoice that are due on or before `today`. */
export function reminderStagesDue(dueDate: string, today: string, days: number[], escalatePuja: number, escalateMgmt: number): ReminderStage[] {
  const out: ReminderStage[] = [];
  for (const d of days) {
    const on = addDaysYmd(dueDate, d);
    if (on <= today) out.push({ stage: `D${d}`, dueOn: on, escalateTo: d >= escalateMgmt ? 'Management' : d >= escalatePuja ? 'Puja' : null });
  }
  for (const [d, who] of [
    [escalatePuja, 'Puja'],
    [escalateMgmt, 'Management'],
  ] as const) {
    const on = addDaysYmd(dueDate, d);
    if (on <= today && !days.includes(d)) out.push({ stage: `ESC${d}`, dueOn: on, escalateTo: who });
  }
  return out.sort((a, b) => a.dueOn.localeCompare(b.dueOn));
}

/** Reminder text (draft) for a client. */
export function reminderText(i: { client: string; invoiceNo: string; invoiceDate: string; amount: number; dueOn: string; daysPastDue: number; poNumber: string }): string {
  const dmy = (d: string) => `${d.slice(8, 10)}-${d.slice(5, 7)}-${d.slice(0, 4)}`;
  return [
    `Dear Sir / Madam,`,
    ``,
    i.daysPastDue < 0
      ? `This is a gentle reminder that our invoice ${i.invoiceNo} dated ${dmy(i.invoiceDate)} (PO ${i.poNumber}) for Rs ${Math.round(i.amount).toLocaleString('en-IN')} falls due on ${dmy(addDaysYmd(i.dueOn, -i.daysPastDue))}.`
      : i.daysPastDue === 0
      ? `This is a gentle reminder that our invoice ${i.invoiceNo} dated ${dmy(i.invoiceDate)} (PO ${i.poNumber}) for Rs ${Math.round(i.amount).toLocaleString('en-IN')} falls due today.`
      : `Our invoice ${i.invoiceNo} dated ${dmy(i.invoiceDate)} (PO ${i.poNumber}) for Rs ${Math.round(i.amount).toLocaleString('en-IN')} is overdue by ${i.daysPastDue} days.`,
    `Kindly arrange the payment at the earliest and share the remittance details.`,
    ``,
    `Regards,`,
    `Accounts – Ceebuild Company`,
  ].join('\n');
}
