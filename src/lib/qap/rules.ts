// QAP rules shared by server and UI (pure): numbering, status flow, deemed release.

export const QAP_STATUSES = ['DRAFT', 'INTERNAL_REVIEW', 'SENT', 'COMMENTS_RECEIVED', 'REVISED', 'APPROVED'] as const;
export type QapStatus = (typeof QAP_STATUSES)[number];

/** Printed in red in the QAP header. */
export const QAP_STATUS_LABEL: Record<QapStatus, string> = {
  DRAFT: 'DRAFT – DATA MISSING',
  INTERNAL_REVIEW: 'DRAFT – INTERNAL REVIEW',
  SENT: 'SENT TO PURCHASER FOR APPROVAL',
  COMMENTS_RECEIVED: 'COMMENTS RECEIVED',
  REVISED: 'REVISED – FOR RE-SUBMISSION',
  APPROVED: 'APPROVED',
};

/** Statuses whose revision can still be regenerated in place (not yet with the purchaser). */
export const EDITABLE_STATUSES: QapStatus[] = ['DRAFT', 'INTERNAL_REVIEW', 'REVISED'];

/** CB/QAP/<order short code>/<serial 3 digits>; the short code is the docket no. without punctuation. */
export function shortCodeOf(docketNo: string | null | undefined, orderId?: number): string {
  const s = String(docketNo ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return s || `ORD${orderId ?? ''}`;
}

export function qapNumber(docketNoOrCode: string, serial: number): string {
  return `CB/QAP/${shortCodeOf(docketNoOrCode)}/${String(serial).padStart(3, '0')}`;
}

/** yyyy-mm-dd + n working days (Sundays skipped). */
export function addWorkingDays(ymd: string, n: number): string {
  const d = new Date(`${ymd}T00:00:00Z`);
  let left = n;
  while (left > 0) {
    d.setUTCDate(d.getUTCDate() + 1);
    if (d.getUTCDay() !== 0) left--;
  }
  return d.toISOString().slice(0, 10);
}

export interface CheckpointDates {
  plannedDate: string | null;
  callDate: string | null;
  responseDate: string | null;
  releasedDate: string | null;
}

/**
 * Deemed release (QAP 8.1): no client/TPI response and not released by (call date, else planned
 * date) + notice days -> "notice lapsed". Display only: 7.1 still needs a real release.
 */
export function deemedLapsed(cp: CheckpointDates, noticeDays: number, today: string): boolean {
  if (cp.releasedDate || cp.responseDate) return false;
  const from = cp.callDate ?? cp.plannedDate;
  if (!from) return false;
  return today > addWorkingDays(from, noticeDays);
}

/** dd-mm-yyyy for the printed QAP. */
export function dmy(d: Date | string | null | undefined): string {
  if (!d) return '';
  const iso = typeof d === 'string' ? d.slice(0, 10) : d.toISOString().slice(0, 10);
  const [y, m, day] = iso.split('-');
  return `${day}-${m}-${y}`;
}

/** The dispatch-clearance hold point that blocks dispatch entries. */
export const DISPATCH_CHECKPOINT = '7.1';

/** The release-for-galvanizing hold point that blocks galvanising OUT challans (Puja 01-12-2026). */
export const GALV_RELEASE_CHECKPOINT = '4.1';
