// Enquiry auto-close as lost (Puja 06-12-2026: offers 50–97 days overdue still sat in her approval list).
// An open enquiry (no outcome, no PO) whose due date passed more than plan_settings.enquiry_auto_lost_days ago is
// closed as "Lost – no response (auto)" by the daily scheduler job; each close is logged and can be reopened. An
// enquiry without a due date counts from the day it was received; an offer sent after that date counts from the day
// it was sent. Pure (tests/enquiryAutoLost.test.ts).

export const AUTO_LOST_NOTE = 'Lost – no response (auto)';
export const AUTO_LOST_CODE = 'NO_RESPONSE';
/** Default when the setting is missing (migration not applied yet). */
export const AUTO_LOST_DEFAULT_DAYS = 30;

export interface AutoLostInput {
  id: number;
  status: string;
  outcome: string | null;
  ordered: boolean;
  /** yyyy-mm-dd */
  dueDate: string | null;
  /** yyyy-mm-dd (mail date, else created) */
  receivedOn: string | null;
  /** yyyy-mm-dd of the last offer sent (a late offer gets its own full wait for the reply). */
  offerSentOn?: string | null;
  /** yyyy-mm-dd: Puja chose "Keep open" in the Regret? list – not closed (nor listed) before this date. */
  keepOpenUntil?: string | null;
}

export interface AutoLostPick {
  id: number;
  basis: 'DUE' | 'RECEIVED' | 'OFFER_SENT';
  basisDate: string;
  daysPast: number;
}

const DAY = 86_400_000;

/** Days setting from a raw value: whole number ≥ 1, else the default. */
export function autoLostDays(raw: unknown): number {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 ? n : AUTO_LOST_DEFAULT_DAYS;
}

/** Enquiries to close today: open, not a request on an open order, due (else received) more than `days` days ago. */
export function autoLostPicks(rows: AutoLostInput[], today: string, days: number): AutoLostPick[] {
  const t = Date.parse(today);
  const out: AutoLostPick[] = [];
  for (const r of rows) {
    if (r.outcome || r.ordered || r.status === 'ORDER_REQUEST') continue;
    if (r.keepOpenUntil && r.keepOpenUntil > today) continue;
    let basis: AutoLostPick['basis'] = r.dueDate ? 'DUE' : 'RECEIVED';
    let d = r.dueDate ?? r.receivedOn;
    if (r.offerSentOn && (!d || r.offerSentOn > d)) {
      basis = 'OFFER_SENT';
      d = r.offerSentOn;
    }
    if (!d) continue;
    const past = Math.floor((t - Date.parse(d)) / DAY);
    if (past > days) out.push({ id: r.id, basis, basisDate: d, daysPast: past });
  }
  return out.sort((a, b) => b.daysPast - a.daysPast || a.id - b.id);
}

/** Outcome note written on the enquiry (kept short; the stamp shows it was the scheduler). */
export const autoLostNote = (p: AutoLostPick, days: number, today: string) =>
  `${AUTO_LOST_NOTE}: ${p.basis === 'DUE' ? 'due' : p.basis === 'OFFER_SENT' ? 'offer sent' : 'received'} ${p.basisDate.split('-').reverse().join('-')}, ${p.daysPast} days past (limit ${days}) – Scheduler ${today}`;

/** True for an outcome note written by the auto-close (shown as "auto" on the enquiry list). */
export const isAutoLost = (note: string | null | undefined) => String(note ?? '').startsWith(AUTO_LOST_NOTE);
