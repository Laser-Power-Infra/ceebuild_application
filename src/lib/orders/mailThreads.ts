// Order -> Mail threads (Puja 01-12-2026, M14 mail 9): pure rules shared by the server matcher,
// the n8n endpoint, the mapping script and the UI. No DB access here.

export const THREAD_CATEGORIES = ['Enquiry/Offer', 'PO/Order', 'Drawings', 'QAP', 'Inspection', 'Dispatch', 'Billing', 'Supplier', 'Internal'] as const;
export type ThreadCategory = (typeof THREAD_CATEGORIES)[number];
export const isThreadCategory = (v: unknown): v is ThreadCategory => THREAD_CATEGORIES.includes(v as ThreadCategory);

/** Our side: a last sender from these is "awaiting their reply", anyone else is "awaiting our reply". */
export const INTERNAL_DOMAINS = ['laserpowerinfra.com', 'ceebuildcompany.com'];
export const CEEBUILD_DOMAIN = 'ceebuildcompany.com';
/** Group mailboxes on public domains that are ours (Arpan, the Laser entry desk). */
export const INTERNAL_ADDRESSES = ['bdlaser.03@gmail.com', 'laserentry.four@gmail.com'];
/** Group companies on the same mailbox (UIC wires: zinc / wire supplier) - never a client domain. */
export const GROUP_DOMAINS = ['uicwires.com'];
/** Mails about building this app (M14 series) quote PO nos. but are not order mail. */
export const NOT_ORDER_SUBJECT = /\bM1[45]\b|ceebuild (app|dashboard)/i;
const PUBLIC_DOMAINS = new Set(['gmail.com', 'googlemail.com', 'yahoo.com', 'yahoo.co.in', 'hotmail.com', 'outlook.com', 'rediffmail.com', 'live.com', 'icloud.com']);

export const gmailThreadLink = (threadId: string) => `https://mail.google.com/mail/u/0/#all/${threadId}`;

/**
 * Thread id from a pasted Gmail link (â€¦/#all/<id>, #inbox/<id>, #search/x/<id>, #label/x/<id>, ?th=<id>)
 * or a bare id. Returns null when nothing usable is found.
 */
export function gmailThreadIdFrom(input: string): string | null {
  const s = String(input ?? '').trim();
  if (!s) return null;
  const th = s.match(/[?&#]th=([A-Za-z0-9]+)/);
  if (th) return th[1];
  if (/^[A-Za-z0-9]{16,}$/.test(s)) return s;
  const hash = s.split('#')[1];
  if (!hash) return null;
  const last = hash.split('?')[0].split('/').filter(Boolean).pop() ?? '';
  return /^[A-Za-z0-9]{16,}$/.test(last) ? last : null;
}

/** A hex Gmail thread id is the id of its first message: the top bits are the time in ms. */
export function firstDateFromThreadId(threadId: string): Date | null {
  if (!/^[0-9a-f]{16}$/i.test(threadId)) return null;
  const ms = Number(BigInt('0x' + threadId) >> BigInt(20));
  return ms > Date.UTC(2004, 0, 1) && ms < Date.UTC(2100, 0, 1) ? new Date(ms) : null;
}

/** Mail addresses in "Name <a@b>, c@d" strings, lower-case, distinct. */
export function addressesOf(...lists: (string | null | undefined)[]): string[] {
  const out = new Set<string>();
  for (const l of lists) for (const m of String(l ?? '').matchAll(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g)) out.add(m[0].toLowerCase());
  return [...out];
}

export const domainOf = (address: string) => address.split('@')[1]?.toLowerCase() ?? '';

export function isInternalAddress(address: string | null | undefined): boolean {
  const a = addressesOf(address)[0];
  if (!a) return false;
  const d = domainOf(a);
  return INTERNAL_ADDRESSES.includes(a) || d.includes('gmdalui') || INTERNAL_DOMAINS.some((x) => d === x || d.endsWith('.' + x));
}

/** A client domain usable for mapping: not ours, not a public mailbox provider. */
export const isClientDomain = (domain: string) => !!domain && !PUBLIC_DOMAINS.has(domain) && !GROUP_DOMAINS.includes(domain) && !isInternalAddress(`x@${domain}`);

export type AwaitingFlag = 'OURS' | 'THEIRS';
/** Last sender ours -> awaiting their reply; anyone else (client, supplier, bounce) -> awaiting our reply. */
export const awaitingFlag = (lastSender: string | null | undefined): AwaitingFlag | null =>
  lastSender && addressesOf(lastSender).length ? (isInternalAddress(lastSender) ? 'THEIRS' : 'OURS') : null;

const RULES: [ThreadCategory, RegExp][] = [
  ['QAP', /\bQAP\b|quality assurance plan/i],
  ['Inspection', /inspect|\bMC\b|material clearance|call letter|\bFAT\b|witness/i],
  ['Drawings', /drawing|\bDRG\b|\bGA\b|\bBOM\b|bill of material|\bGTP\b|\bAD-\d|assembly/i],
  ['Dispatch', /dispatch|despatch|\bDI\b|delivery|\bLR\b|e-?way|vehicle|truck|transport|consignment/i],
  ['Billing', /invoice|\bbill\b|billing|payment|advance|\bPBG\b|\bLC\b|debit note|credit note|\bGST\b|remittance/i],
  ['Supplier', /indent|supplier|vendor|aanchal|avirup|galvani[sz]er|\bRM\b|raw material|steel rate|purchase enquiry/i],
  ['PO/Order', /\bP\.?O\b|purchase order|order confirmation|\bLOI\b|work order|amendment|order/i],
  ['Enquiry/Offer', /enquiry|inquiry|quotation|\bquote|offer|\bRFQ\b|requir|price|rate/i],
];

/** Category from the subject (first matching rule, most specific first); all-internal threads are Internal. */
export function categorize(subject: string | null | undefined, participants: string[] = []): ThreadCategory {
  const s = String(subject ?? '').replace(/^((re|fw|fwd)\s*:\s*)+/i, '');
  for (const [cat, re] of RULES) if (re.test(s)) return cat;
  if (participants.length && participants.every((p) => isInternalAddress(p))) return 'Internal';
  return 'PO/Order';
}

// ---------- matching ----------

/** Upper-case words separated by single spaces, padded, so a phrase match is a whole-word match. */
export const words = (s: string | null | undefined) => ` ${String(s ?? '').toUpperCase().replace(/[^0-9A-Z]+/g, ' ').trim()} `;

const GENERIC = new Set(
  'SBPDCL NBPDCL APDCL UPCL WBSEDCL KESCO PVVNL MVVNL DVVNL PUVVNL JBVNL TPDDL CESC RDSS PROJECT PROJECTS PKG PACKAGE LOT AIIB PHASE THE OF AND FOR ON TURNKEY BASIS LINES LINE SS S HT LT WORK WORKS SUPPLY GI MS STRUCTURE STRUCTURES IRRIGATION SUBSTATION DISTRICT ZONE CIRCLE DIVISION NAGAR NIGAM UNDERGROUNDING'.split(' '),
);

export interface OrderKeys {
  orderId: number;
  poNumber: string;
  docketNo: string | null;
  project: string | null;
  /** Client mail domains: the PO contact's, plus external domains of threads already mapped by PO / docket / hand. */
  domains: string[];
  /** Earliest date a domain-only thread may have (enquiries come before the PO). */
  since: Date | null;
}

/** Whole-word search phrases for a PO no.: the whole number, plus its last part when that is specific. */
export function poPhrases(poNumber: string): string[] {
  const out = [words(poNumber)];
  const last = poNumber.split(/[/\\]/).pop()?.trim() ?? '';
  if (last && last !== poNumber.trim() && last.replace(/[^0-9A-Z]/gi, '').length >= 6 && /\d/.test(last)) out.push(words(last));
  return out.filter((p) => p.trim().replace(/ /g, '').length >= 5);
}

/** Distinctive project words (generic ones like RDSS / PROJECT / PKG dropped); null when nothing specific is left. */
export function projectPhrase(project: string | null | undefined): string | null {
  const w = words(project).trim().split(' ').filter((x) => x.length >= 4 && !GENERIC.has(x) && !/^\d+$/.test(x));
  return w.length && w.join('').length >= 6 ? ` ${w.join(' ')} ` : null;
}

export interface ThreadFacts {
  threadId: string;
  subject: string | null;
  /** Body text, attachment names - anything the PO / docket no. may be written in. */
  text: string;
  /** Every address in the thread (from, to, cc). */
  participants: string[];
  lastDate: Date | null;
}

export type MatchReason = 'PO' | 'DOCKET' | 'PROJECT' | 'DOMAIN';

/**
 * Which orders a thread belongs to, and why. PO no. / docket no. anywhere in the thread; project name
 * in the subject only (projects recur in internal mail); client domain only when that domain belongs
 * to one open order alone, Ceebuild is on the thread and it is not older than the order's window.
 */
export function matchThread(t: ThreadFacts, orders: OrderKeys[]): { orderId: number; reasons: MatchReason[] }[] {
  if (NOT_ORDER_SUBJECT.test(t.subject ?? '')) return [];
  const hay = words(`${t.subject ?? ''} ${t.text}`);
  const subj = words(t.subject);
  const domains = new Set(t.participants.map(domainOf).filter(isClientDomain));
  const domainOwners = new Map<string, number>();
  for (const o of orders) for (const d of new Set(o.domains)) domainOwners.set(d, (domainOwners.get(d) ?? 0) + 1);
  const out: { orderId: number; reasons: MatchReason[] }[] = [];
  for (const o of orders) {
    const reasons: MatchReason[] = [];
    if (poPhrases(o.poNumber).some((p) => hay.includes(p))) reasons.push('PO');
    if (o.docketNo && words(o.docketNo).trim().length >= 5 && hay.includes(words(o.docketNo))) reasons.push('DOCKET');
    const pp = projectPhrase(o.project);
    // The mailbox is shared with the whole Laser group (cable / conductor jobs on the same projects):
    // a project-name match counts only when Ceebuild or the order's client is on the thread.
    const ours = t.participants.some((a) => domainOf(a) === CEEBUILD_DOMAIN) || o.domains.some((d) => domains.has(d));
    if (pp && ours && subj.includes(pp)) reasons.push('PROJECT');
    const ownDomain = o.domains.some((d) => domains.has(d) && domainOwners.get(d) === 1);
    const ceebuild = t.participants.some((a) => domainOf(a) === CEEBUILD_DOMAIN);
    if (ownDomain && ceebuild && (!o.since || !t.lastDate || t.lastDate >= o.since)) reasons.push('DOMAIN');
    if (reasons.length) out.push({ orderId: o.orderId, reasons });
  }
  // A project phrase shared by several orders (e.g. three Rishikesh POs) maps to each of them only with
  // another reason; alone it is ambiguous.
  const projectOnly = out.filter((m) => m.reasons.length === 1 && m.reasons[0] === 'PROJECT');
  return projectOnly.length > 1 ? out.filter((m) => !projectOnly.includes(m)) : out;
}

/** The flag a thread shows: awaiting our reply only until someone marks it "no reply needed" after the last mail. */
export function threadFlag(t: { lastSender: string | null; lastDate: Date | null; noReplyAt: Date | null }): AwaitingFlag | 'DONE' | null {
  const f = awaitingFlag(t.lastSender);
  if (f === 'OURS' && t.noReplyAt && (!t.lastDate || t.noReplyAt >= t.lastDate)) return 'DONE';
  return f;
}
