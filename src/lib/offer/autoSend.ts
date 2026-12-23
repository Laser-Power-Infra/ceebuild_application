// Offer auto-send rules (Puja Agarwal, GM, 01-12-2026 – amended point 1 of the automated BOM check).
// Pure: tests/offerAutoSend.test.ts.
//
// - All checks C1–C12 pass ("Approved – auto"): the offer is generated and SENT TO THE PARTY
//   automatically – Puja's approval is not needed.
// - Any check fails: the offer is held for Puja (failed checks + AI explanation, existing mail); it
//   goes out only after she approves (Approve → generate + send).
// - Puja can switch auto-send off for a party or a docket ("Hold for Puja").
// - Global switch OFFER_AUTO_SEND (plan_settings.offer_auto_send, default OFF): while OFF everything
//   runs except the actual mail to the party, which is logged as "would send".

import { createHash } from 'crypto';

export type OfferMode = 'AUTO' | 'PUJA_APPROVED';
export type OfferAction = 'SEND' | 'WOULD_SEND' | 'HELD';

export interface OfferDecisionInput {
  mode: OfferMode;
  /** Latest BOM check of the current BOM version. */
  checkStatus: string | null;
  /** The latest run is of the current BOM (not stale / superseded). */
  checkCurrent: boolean;
  /** plan_settings.offer_auto_send. */
  globalOn: boolean;
  docketHold: { reason: string | null } | null;
  partyHold: { reason: string | null } | null;
  /** Offer content problems (manual price not approved, unit mismatch, finish missing, no value …). */
  blockers: string[];
  /** What the two AI readers found against BOM + cost (null = nothing / not read). */
  aiFinding?: string | null;
  /** Party mail address(es). */
  to: string[];
  /** Why mail may not go from this process at all (test run, OFFER_MAIL=off, n8n not set up); null = may. */
  mailGuard: string | null;
}

export interface OfferDecision {
  action: OfferAction;
  reason: string;
}

/** What happens to the offer. HELD = waits for Puja; WOULD_SEND = generated + logged, not mailed. */
export function decideOffer(i: OfferDecisionInput): OfferDecision {
  if (!i.checkCurrent) return { action: 'HELD', reason: 'BOM changed after the check – the new check decides.' };
  // Rules passed, the two AI readers did not confirm BOM + cost (23-12-2026): the finding itself is the reason.
  if (i.mode === 'AUTO' && i.checkStatus !== 'APPROVED_AUTO' && i.aiFinding) return { action: 'HELD', reason: `Held for Puja – AI double check: ${i.aiFinding}` };
  if (i.mode === 'AUTO' && i.checkStatus !== 'APPROVED_AUTO') return { action: 'HELD', reason: 'BOM check not passed – held for Puja’s approval (failed checks and explanation mailed to her).' };
  if (i.mode === 'PUJA_APPROVED' && i.checkStatus !== 'APPROVED_PUJA' && i.checkStatus !== 'APPROVED_AUTO') return { action: 'HELD', reason: `BOM check is ${i.checkStatus ?? 'not run'} – not approved.` };
  if (i.blockers.length) return { action: 'HELD', reason: `Offer blocked: ${i.blockers.join('; ')}` };
  if (i.mode === 'AUTO' && i.docketHold) return { action: 'HELD', reason: `Hold for Puja (docket)${i.docketHold.reason ? `: ${i.docketHold.reason}` : ''}` };
  if (i.mode === 'AUTO' && i.partyHold) return { action: 'HELD', reason: `Hold for Puja (party)${i.partyHold.reason ? `: ${i.partyHold.reason}` : ''}` };
  if (!i.to.length) return { action: 'HELD', reason: 'No party mail address (docket offer mail, enquiry / PO sender, order mail threads) – add it on the docket.' };
  if (!i.globalOn) return { action: 'WOULD_SEND', reason: 'OFFER_AUTO_SEND is OFF – generated and logged, not mailed to the party.' };
  if (i.mailGuard) return { action: 'WOULD_SEND', reason: `Not mailed: ${i.mailGuard}.` };
  return { action: 'SEND', reason: i.mode === 'AUTO' ? 'All checks passed – sent automatically.' : 'Approved by Puja – sent.' };
}

/** One key per party name (case, spacing, punctuation and Pvt / Ltd variants ignored). */
export function partyKey(name: string | null | undefined): string {
  return String(name ?? '')
    .toUpperCase()
    .replace(/&/g, ' AND ')
    .replace(/\b(M\/S|MESSRS)\b/g, ' ')
    .replace(/\b(PRIVATE|PVT|LIMITED|LTD|CO|COMPANY|CORPN|CORPORATION)\b\.?/g, ' ')
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim();
}

/** Our own domains: never a party address (a forwarded enquiry shows info@ as sender). */
export const OWN_MAIL_DOMAINS = ['ceebuildcompany.com'];

/** Mail addresses in a text ("Name <a@b>, c@d"), lower-case, unique, our own domains removed. */
/**
 * Party mail for the offer (Puja 06-12-2026): the first source that has a party address, in this order – docket offer
 * mail, enquiry mail sender, PO mail sender, other mails of the docket, the order's mail threads. Our own domains
 * never count. Taken on its own – the offer is not held for a missing address while any of these has one.
 */
export function pickPartyEmails(sources: { source: string; text: string | null | undefined }[]): { to: string[]; source: string } {
  for (const s of sources) {
    const e = extractEmails(s.text);
    if (e.length) return { to: e.slice(0, 3), source: s.source };
  }
  return { to: [], source: 'none' };
}

export function extractEmails(text: string | null | undefined, own: string[] = OWN_MAIL_DOMAINS): string[] {
  const out = new Set<string>();
  for (const m of String(text ?? '').matchAll(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi)) {
    const e = m[0].toLowerCase();
    if (!own.some((d) => e.endsWith(`@${d}`) || e.endsWith(`.${d}`))) out.add(e);
  }
  return [...out];
}

export interface OfferLineLike {
  itemNameParty?: string | null;
  ourItemName?: string | null;
  separateLine?: boolean;
  serviceLine?: boolean;
  finish?: string | null;
  manualPrice?: { approvedBy: string | null };
  offer?: { same: boolean; rate: number | null; value: number | null; mismatch: string | null } | null;
}

/** The same internal checks the quotation page shows (never printed): any of them holds the offer. */
export function offerBlockers(items: OfferLineLike[], isFinish: (f: string | null | undefined) => boolean): string[] {
  const out: string[] = [];
  if (!items.length) return ['no quoted lines'];
  const name = (i: OfferLineLike) => (i.itemNameParty || i.ourItemName || 'item').slice(0, 40);
  const manual = items.filter((i) => i.manualPrice && !i.manualPrice.approvedBy);
  if (manual.length) out.push(`${manual.length} manual price line(s) not approved by Admin (${manual.slice(0, 3).map(name).join(', ')})`);
  const unit = items.filter((i) => i.offer?.mismatch || (i.offer && !i.offer.same && i.offer.rate !== null));
  if (unit.length) out.push(`${unit.length} line(s) not quoted in the enquiry unit (${unit.slice(0, 3).map(name).join(', ')})`);
  const finish = items.filter((i) => !i.separateLine && !isFinish(i.finish));
  if (finish.length) out.push(`${finish.length} line(s) finish not specified (${finish.slice(0, 3).map(name).join(', ')})`);
  // A service line (freight per trip) with its rate but no qty is a rate offer, not a missing value.
  const noValue = items.filter((i) => !(i.offer?.value && i.offer.value > 0) && !(i.serviceLine && i.offer?.rate && i.offer.rate > 0));
  if (noValue.length) out.push(`${noValue.length} line(s) without an offer value (${noValue.slice(0, 3).map(name).join(', ')})`);
  return out;
}

/** Same offer content = same hash: an identical offer is never sent twice for a docket. */
export function offerContentHash(v: unknown): string {
  const norm = (x: unknown): unknown => {
    if (Array.isArray(x)) return x.map(norm);
    if (x && typeof x === 'object' && !(x instanceof Date)) return Object.fromEntries(Object.keys(x as object).sort().map((k) => [k, norm((x as Record<string, unknown>)[k])]));
    return x instanceof Date ? x.toISOString() : x;
  };
  return createHash('sha256').update(JSON.stringify(norm(v))).digest('hex');
}

// ------------------------------------------------------------------ daily summary to Puja

export interface SummaryRow {
  id: number;
  docketId: number;
  docketNo: string | null;
  partyName: string | null;
  mode: string;
  status: string;
  reason: string | null;
  toEmails: string | null;
  offerValue: number | null;
  createdAt: string;
  sentAt: string | null;
  runId: number | null;
  checks: string | null;
  pdfUrl: string | null;
}

const inr = (n: number | null) => (n === null ? '–' : `Rs ${n.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`);
const time = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' }) : '–');

/**
 * Puja's daily mail: every offer sent automatically today; while OFFER_AUTO_SEND is OFF they are listed
 * as "would have been sent". Held / failed offers follow so nothing waits unseen.
 */
export function offerDailySummary(rows: SummaryRow[], dateIst: string, globalOn: boolean, base: string): { subject: string; body: string; counts: Record<string, number> } {
  const sent = rows.filter((r) => r.status === 'SENT' && r.mode === 'AUTO');
  const wouldSend = rows.filter((r) => r.status === 'WOULD_SEND' && r.mode === 'AUTO');
  const approved = rows.filter((r) => r.mode === 'PUJA_APPROVED' && (r.status === 'SENT' || r.status === 'WOULD_SEND'));
  const held = rows.filter((r) => r.status === 'HELD');
  const failed = rows.filter((r) => r.status === 'FAILED');
  const d = dateIst.split('-').reverse().join('-');
  const line = (r: SummaryRow) =>
    `- ${r.docketNo ?? '–'} · ${r.partyName ?? '–'} · ${inr(r.offerValue)} · ${r.status === 'SENT' ? `sent ${time(r.sentAt)} to ${r.toEmails ?? '–'}` : r.status === 'WOULD_SEND' ? `would have been sent ${time(r.createdAt)} to ${r.toEmails ?? '(no address)'}` : r.reason ?? r.status}${r.checks ? ` · checks: ${r.checks}` : ''}${r.pdfUrl ? `\n  Offer PDF: ${base}${r.pdfUrl}` : ''}${r.runId ? `\n  Check report: ${base}/costing/docket/${r.docketId}/bom-check/${r.runId}` : ''}`;
  const sec = (title: string, xs: SummaryRow[]) => (xs.length ? [`${title} (${xs.length})`, ...xs.map(line), ''] : []);
  const body = [
    'Dear Madam,',
    '',
    globalOn
      ? `Offers sent automatically on ${d} (all BOM checks C1–C12 passed – your approval not needed):`
      : `OFFER_AUTO_SEND is OFF: no offer was mailed to a party. Offers that WOULD HAVE BEEN SENT automatically on ${d} (all BOM checks C1–C12 passed):`,
    '',
    ...(globalOn ? sec('Sent automatically', sent) : sec('Would have been sent', wouldSend)),
    ...(globalOn && wouldSend.length ? sec('Generated, not mailed (mail blocked on the server)', wouldSend) : []),
    ...(!sent.length && !wouldSend.length ? ['No offer passed all checks today.', ''] : []),
    ...sec('Sent after your approval', approved),
    ...sec('Held for you (failed checks / Hold for Puja / offer problems)', held),
    ...sec('Failed to send', failed),
    '(Ceebuild app – offer auto-send log on each docket costing page.)',
  ].join('\n');
  const counts = { sent: sent.length, wouldSend: wouldSend.length, approved: approved.length, held: held.length, failed: failed.length };
  const subject = `CEEBUILD : Offers ${globalOn ? 'sent automatically' : 'that would have been sent (auto-send OFF)'} – ${d} – ${globalOn ? sent.length : wouldSend.length}`;
  return { subject, body, counts };
}
