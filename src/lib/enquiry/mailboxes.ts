/**
 * Enquiry mailboxes (user 05-12-2026): the Ceebuild mailbox (info@, mail archive through n8n) and Puja's mailbox
 * (puja.agarwal@laserpowerinfra.com, read by n8n) both create enquiries – one enquiry per unique mail thread. The
 * same enquiry seen in both mailboxes (copied / forwarded) is recorded once: matched by the first message's
 * Message-ID, else by the same subject within 3 days. Pure.
 */

export const MAILBOXES = {
  ceebuild: { address: 'info@ceebuildcompany.com', label: 'Ceebuild mailbox', refPrefix: 'thread:' },
  puja: { address: 'puja.agarwal@laserpowerinfra.com', label: "Puja's mailbox", refPrefix: 'puja:thread:' },
} as const;
export type Mailbox = keyof typeof MAILBOXES;
export const isMailbox = (v: unknown): v is Mailbox => typeof v === 'string' && v in MAILBOXES;

/** Thread reference of a mailbox (the Ceebuild one keeps the old "thread:<id>" form). */
export const threadRefFor = (mailbox: Mailbox, threadId: string) => `${MAILBOXES[mailbox].refPrefix}${threadId}`;

/** Subject without RE: / FW: / FWD: prefixes, case, punctuation and spaces – for the cross-mailbox match. */
export function subjectKey(subject: string | null | undefined): string | null {
  let s = String(subject ?? '').trim();
  for (let i = 0; i < 6; i++) s = s.replace(/^\s*(re|fw|fwd|aw|wg)\s*(\[\d+\])?\s*:\s*/i, '');
  const k = s.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return k.length >= 12 ? k.slice(0, 200) : null;
}

export const messageIdKey = (id: string | null | undefined) => {
  const s = String(id ?? '').trim().replace(/^<|>$/g, '').toLowerCase();
  return s.length >= 6 ? s : null;
};

export interface MailSeen { mailbox: string | null; messageId: string | null; subjectKey: string | null; mailDate: Date | null }

/** Same mail thread already recorded from the other mailbox? Message-ID first, else subject within 3 days. */
export function sameEnquiryMail(a: MailSeen, b: MailSeen): boolean {
  if (a.messageId && b.messageId) return a.messageId === b.messageId;
  if (!a.subjectKey || a.subjectKey !== b.subjectKey) return false;
  if (!a.mailDate || !b.mailDate) return false;
  return Math.abs(a.mailDate.getTime() - b.mailDate.getTime()) <= 3 * 86400_000;
}
