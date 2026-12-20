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

/** Sender e-mail (lower case) from "Name <a@b.com>" or a bare address. */
export function senderEmail(sender: string | null | undefined): string | null {
  const m = String(sender ?? '').match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
  return m ? m[0].toLowerCase() : null;
}

/**
 * Puja 20-12-2026 ("how is it matched as same enquiry – sender, subject, date of receipt, content"): without an
 * enquiry no., a mail joins an existing docket only when an enquiry on that docket has the same subject (Re: / Fwd:
 * ignored) and the same sender (a new ENQUIRY) or the same sender domain (an amendment / clarification reply). Party,
 * utility or state alone never put two mails on one docket. A repeat ENQUIRY so linked is listed under "Same docket
 * on two enquiries" for Puja (Own docket no. / Same enquiry) – never merged silently.
 */
export function sameMailAsDocket(
  mail: { sender: string | null; subject: string | null; kind: string },
  onDocket: { sender: string | null; subject: string | null }[],
): boolean {
  const s = subjectKey(mail.subject);
  const from = senderEmail(mail.sender);
  if (!s || !from) return false;
  const dom = from.split('@')[1];
  return onDocket.some((d) => {
    if (subjectKey(d.subject) !== s) return false;
    const f = senderEmail(d.sender);
    if (!f) return false;
    return mail.kind === 'ENQUIRY' ? f === from : f.split('@')[1] === dom;
  });
}
