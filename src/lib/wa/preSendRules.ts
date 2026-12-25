// Check before EVERY WhatsApp (Puja 24-12-2026 "revalidate the data before each message, no duplicates"; 25-12-2026
// "hr whatsapp se phle check ka trigger?"). Pure rules; the reads are in ./preSend.ts.

/** Same text, whatever the date in it, the "Reminder" head or the spacing. Times stay (hourly question). */
export const waKey = (s: string | null | undefined) =>
  String(s ?? '')
    .replace(/^Reminder – still open:\s*/i, '')
    .replace(/\b\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}\b|\b\d{4}-\d{2}-\d{2}\b/g, '<date>')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

/** Hours in which the same text does not go to the same chat again (under the 24 h of WA_REMIND_HOURS). */
export const DUPLICATE_HOURS = 20;
/** A message without a record to look at is not sent once its text is this old. */
export const STALE_HOURS = 72;

export interface SourceFacts {
  refTable: string | null;
  /** The record behind the message: null = not found, undefined = this kind has no record the app can look at. */
  status: string | null | undefined;
  orderClosed?: boolean;
  createdAt: Date;
  /** Already sent once (this is a reminder of an open item) – its age says nothing, only a reply / Done closes it. */
  sentBefore?: boolean;
}
const OPEN_STATUS: Record<string, string[]> = {
  approval_requests: ['PENDING'],
  approval_queue: ['PENDING'],
  admin_tasks: ['OPEN'],
  stock_allocations: ['APPROVED', 'PENDING'],
  pending_inputs: ['OPEN', 'RETURNED'],
  vendor_notices: ['OPEN', 'ACKNOWLEDGED'],
  dispatch_instructions: ['OPEN'],
  puja_msgs_2112: ['OPEN'],
};

/** Why the message must not go now (null = still true, may go). */
export function sourceStop(f: SourceFacts, now: Date): string | null {
  if (f.orderClosed) return 'order cancelled / closed';
  if (f.status === undefined) {
    if (f.sentBefore) return null;
    const h = (now.getTime() - f.createdAt.getTime()) / 3600_000;
    return h > STALE_HOURS ? `text is ${Math.floor(h)} h old and has no record to check it against` : null;
  }
  if (f.status === null) return 'the record is no longer there';
  const open = OPEN_STATUS[f.refTable ?? ''];
  return open && !open.includes(f.status) ? `already ${f.status.toLowerCase()}` : null;
}
