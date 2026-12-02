// Pending inputs page (spec §2 / 7D, sent 01-12 23:28): one line per input awaited from management /
// staff; owner set by Puja; comment + attachment thread; reminders; Puja Accepts or Returns an answer.
// Pure: status rules and reminder timing.

export const PI_STATUS = ['OPEN', 'ANSWERED', 'ACCEPTED', 'RETURNED'] as const;
export type PiStatus = (typeof PI_STATUS)[number];
export const PI_STATUS_LABEL: Record<PiStatus, string> = { OPEN: 'Open', ANSWERED: 'Answered – to review', ACCEPTED: 'Accepted', RETURNED: 'Returned – answer again' };

export type PiAction = 'COMMENT' | 'ANSWER' | 'ACCEPT' | 'RETURN';

/** New status after an action, or an error text. Only an Admin (Puja) accepts / returns. */
export function piTransition(status: string, action: PiAction, isAdmin: boolean): { status: PiStatus } | { error: string } {
  const s = (PI_STATUS as readonly string[]).includes(status) ? (status as PiStatus) : 'OPEN';
  switch (action) {
    case 'COMMENT':
      return { status: s };
    case 'ANSWER':
      if (s === 'ACCEPTED') return { error: 'This input is already accepted.' };
      return { status: 'ANSWERED' };
    case 'ACCEPT':
    case 'RETURN':
      if (!isAdmin) return { error: 'Only an Admin (Puja) can accept or return an answer.' };
      if (s === 'ACCEPTED' && action === 'ACCEPT') return { error: 'Already accepted.' };
      return { status: action === 'ACCEPT' ? 'ACCEPTED' : 'RETURNED' };
  }
}

/**
 * A reminder is due for an open / returned line with an owner when the due date has passed or there
 * is no due date, and the last reminder (or creation) is at least `everyDays` days ago.
 */
export function reminderDue(p: { status: string; ownerName: string | null; dueDate: string | null; lastReminderAt: string | null; createdAt: string }, today: string, everyDays: number): boolean {
  if (!(p.status === 'OPEN' || p.status === 'RETURNED') || !p.ownerName) return false;
  if (p.dueDate && p.dueDate > today) return false;
  const last = (p.lastReminderAt ?? p.createdAt).slice(0, 10);
  return (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${last}T00:00:00Z`)) / 86400000 >= everyDays;
}

/** Reminder text (WhatsApp / mail). */
export function reminderText(p: { lineNo: number; title: string; ownerName: string | null; dueDate: string | null }, link: string): string {
  return `Reminder – pending input #${p.lineNo}: ${p.title}${p.dueDate ? ` (due ${p.dueDate})` : ''}.\nOwner: ${p.ownerName ?? '–'}.\nPlease reply / attach in the app: ${link}`;
}
