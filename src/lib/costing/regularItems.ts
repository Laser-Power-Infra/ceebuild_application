// Regular non-kg items (fasteners, earthing coil, danger plates, mesh …) – monthly rate enquiry, reply check and master
// update (Puja 25-12-2026, voice: "jo regular aane wale items hain jo hum kg basis pe nahi le rahe, unka bhi regular
// interval pe offer lena chahiye … aur master me woh rate auto update ho"). Pure functions.
import { rateTag } from './rmQuote';

export interface RegularItem {
  itemKey: string;
  label: string;
  spec: string | null;
  unit: string;
  rateKind: string;
}

export const REGULAR_FAMILY = 'REGULAR_ITEMS';
export const REGULAR_ENQUIRY_STATUS = 'REGULAR';

/** Stale when there is no rate, or the latest is older than `maxDays`. */
export function isStale(latestEffective: string | null, today: string, maxDays: number): boolean {
  if (!latestEffective) return true;
  const age = (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${latestEffective}T00:00:00Z`)) / 86400000;
  return age > maxDays;
}

/** One mail per supplier: the items with spec and unit, no site / client names; reply keeping the subject tag. */
export function regularEnquiryMail(e: { id: number; items: RegularItem[]; date: string; replyDays: number }): { subject: string; body: string } {
  const subject = `Rate enquiry – regular items (${e.items.length}) ${rateTag(e.id)}`;
  const body = [
    'Dear Sir,',
    '',
    'Please send your best current rate for the following items (regular monthly requirement):',
    '',
    ...e.items.map((i, n) => `  ${n + 1}. ${i.label}${i.spec ? ` – ${i.spec}` : ''} (rate per ${i.unit})`),
    '',
    'Please state for each item: rate per unit (GST extra), basis (FOR Dhulagarh / ex-works), validity of the offer (days) and minimum quantity.',
    `Please reply on this mail within ${e.replyDays} days, keeping the subject as it is.`,
    '',
    'Regards,',
    'Purchase',
    `(${e.date})`,
  ].join('\n');
  return { subject, body };
}

const norm = (s: string | null | undefined) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/** Item a reply line is for: exact key / label, else the label contained in the line text. */
export function matchItem<T extends RegularItem>(text: string | null | undefined, items: T[]): T | null {
  const t = norm(text);
  if (!t) return items.length === 1 ? items[0] : null;
  return items.find((i) => norm(i.itemKey) === t || norm(i.label) === t) ?? items.find((i) => t.includes(norm(i.label)) || norm(i.label).includes(t)) ?? null;
}

export interface RegularCheck {
  ok: boolean;
  rate: number | null;
  movePct: number | null;
  fails: string[];
}

/** Reply line check: a rate > 0 (GST included = / 1.18), validity >= minValidity days if stated, within ±maxMovePct of the last rate. */
export function checkRegularQuote(l: { rate: unknown; gst?: string | null; validityDays?: unknown }, last: number | null, o: { maxMovePct: number; minValidityDays: number }): RegularCheck {
  const fails: string[] = [];
  let rate = Number(l.rate);
  if (!Number.isFinite(rate) || rate <= 0) return { ok: false, rate: null, movePct: null, fails: ['no rate'] };
  if (/incl/i.test(String(l.gst ?? ''))) rate = rate / 1.18;
  rate = Math.round(rate * 100) / 100;
  const v = l.validityDays === null || l.validityDays === undefined || l.validityDays === '' ? null : Number(l.validityDays);
  if (v !== null && Number.isFinite(v) && v < o.minValidityDays) fails.push(`validity ${v} days (< ${o.minValidityDays})`);
  const movePct = last && last > 0 ? Math.round(((rate - last) / last) * 1000) / 10 : null;
  if (movePct !== null && Math.abs(movePct) > o.maxMovePct) fails.push(`moves ${movePct} % from the last rate ${last} (limit ±${o.maxMovePct} %)`);
  return { ok: fails.length === 0, rate, movePct, fails };
}
