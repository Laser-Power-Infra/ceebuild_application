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

/** Working days (Sundays off) from `from` to `to`: Fri -> Tue = 3. 0 or negative when `to` is not after `from`. */
export function workingDaysBetween(from: string, to: string): number {
  if (to <= from) return to === from ? 0 : -workingDaysBetween(to, from);
  const d = new Date(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  let n = 0;
  while (d.getTime() < end) {
    d.setUTCDate(d.getUTCDate() + 1);
    if (d.getUTCDay() !== 0) n++;
  }
  return n;
}

/**
 * QAP 8.1 (LCC QAP Rev 2/3 mail): a written inspection call at least `noticeDays` working days
 * before the proposed inspection date. Returns the problem text, or null when the notice is enough.
 */
export function noticeShortfall(callDate: string, proposedDate: string | null, noticeDays: number): string | null {
  if (!proposedDate) return 'No proposed inspection date on the call.';
  const n = workingDaysBetween(callDate, proposedDate);
  if (n >= noticeDays) return null;
  return `Only ${Math.max(0, n)} working day(s) between the call (${dmy(callDate)}) and the proposed inspection (${dmy(proposedDate)}); QAP 8.1 needs at least ${noticeDays}.`;
}

/** A DCC (F-06 DISPATCH_CLEARANCE) QA record, as seen by the 7.1 gate. */
export interface DccRecord {
  lotType: string;
  lotId: number | null;
  hasFile: boolean;
}

/**
 * Hold point 7.1 needs the purchaser's DCC on file (F-06 record with the certificate), not just a
 * released date. Dispatch (no consignment yet): any DCC record of the order. Invoice against a
 * dispatch: an order-level DCC or one for that consignment; an invoice without a dispatch: any DCC.
 */
export function dccCovers(records: DccRecord[], dispatchId: number | null): boolean {
  const withFile = records.filter((r) => r.hasFile);
  if (dispatchId === null) return withFile.length > 0;
  return withFile.some((r) => r.lotType === 'ORDER' || (r.lotType === 'CONSIGNMENT' && r.lotId === dispatchId));
}
