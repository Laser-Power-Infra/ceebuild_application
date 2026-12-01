// Approval register – pure rules (Puja Agarwal, mail 01-12-2026, message 8). Client-safe (no server imports).

export const DOC_TYPES = ['QAP', 'DRAWING', 'AD', 'OTHER'] as const;
export type DocType = (typeof DOC_TYPES)[number];
export const DOC_TYPE_LABEL: Record<DocType, string> = { QAP: 'QAP', DRAWING: 'Drawing (GA / for approval)', AD: 'Assembly drawing (AD)', OTHER: 'Other' };

export const REGISTER_STATUSES = ['Sent', 'Approved', 'Approved with comments', 'Rejected', 'Superseded'] as const;
export type RegisterStatus = (typeof REGISTER_STATUSES)[number];
export const isRegisterStatus = (s: unknown): s is RegisterStatus => (REGISTER_STATUSES as readonly string[]).includes(String(s));
export const APPROVED_STATUSES: readonly RegisterStatus[] = ['Approved', 'Approved with comments'];
export const isApproved = (s: string | null | undefined) => (APPROVED_STATUSES as readonly string[]).includes(String(s));

/** Working days pending before an entry is flagged. */
export const PENDING_FLAG_WORKING_DAYS = 3;

/** yyyy-mm-dd of a Date (UTC date part). */
const ymd = (d: Date) => d.toISOString().slice(0, 10);

/**
 * Working days (Mon–Sat, Sunday off – the factory week) after `from` up to and including `to`.
 * Same day = 0. Holidays are not in a master yet.
 */
export function workingDaysBetween(from: string, to: string): number {
  const a = new Date(`${from.slice(0, 10)}T00:00:00Z`);
  const b = new Date(`${to.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime()) || b <= a) return 0;
  let n = 0;
  for (let d = new Date(a.getTime() + 86400000); d <= b; d = new Date(d.getTime() + 86400000)) if (d.getUTCDay() !== 0) n++;
  return n;
}

/** Calendar days pending (Sent entries only), and the > 3 working days flag. */
export function pendingInfo(e: { status: string; dateSent: string | null }, today: string): { daysPending: number | null; workingDays: number | null; overdue: boolean } {
  if (e.status !== 'Sent' || !e.dateSent) return { daysPending: null, workingDays: null, overdue: false };
  const days = Math.max(0, Math.round((new Date(`${today}T00:00:00Z`).getTime() - new Date(`${e.dateSent}T00:00:00Z`).getTime()) / 86400000));
  const wd = workingDaysBetween(e.dateSent, today);
  return { daysPending: days, workingDays: wd, overdue: wd > PENDING_FLAG_WORKING_DAYS };
}

/** Revision order: "R3" / "3" / "Rev 3" compare by number, else text. */
export function compareRev(a: string, b: string): number {
  const n = (s: string) => Number(String(s).replace(/^(rev\.?\s*|r)/i, ''));
  const x = n(a);
  const y = n(b);
  if (Number.isFinite(x) && Number.isFinite(y)) return x - y;
  return String(a).localeCompare(String(b));
}

/**
 * QAP gate of the inspection offer: approved when the order's in-app QAP is APPROVED, or the latest
 * non-superseded QAP entry of the register is Approved / Approved with comments.
 */
export function qapGate(appQapStatus: string | null, entries: { docNo: string; rev: string; status: string; dateSent: string | null }[]): { approved: boolean; detail: string } {
  if (appQapStatus === 'APPROVED') return { approved: true, detail: 'QAP approved by the client (QAP tab).' };
  const live = entries.filter((e) => e.status !== 'Superseded');
  const approved = live.find((e) => isApproved(e.status));
  if (approved) return { approved: true, detail: `QAP ${approved.docNo} Rev ${approved.rev} ${approved.status.toLowerCase()}.` };
  if (live.length) {
    const l = [...live].sort((a, b) => compareRev(b.rev, a.rev))[0];
    return { approved: false, detail: `QAP ${l.docNo} Rev ${l.rev} is ${l.status.toLowerCase()}${l.dateSent ? ` (sent ${l.dateSent})` : ''} – not approved by the client yet.` };
  }
  if (appQapStatus) return { approved: false, detail: `QAP is ${appQapStatus.toLowerCase().replace(/_/g, ' ')} – not approved by the client yet.` };
  return { approved: false, detail: 'No QAP sent / approved for this order.' };
}

export const todayYmd = () => ymd(new Date(Date.now() + 5.5 * 3600000));
