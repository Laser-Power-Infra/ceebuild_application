/**
 * Offer "subject to approval" clause and regret letter wording (03-12-2026 r4; Puja's enquiries/admin
 * mail §6: a state-specific mandatory utility without a pre-approved drawing = "subject to approval /
 * regret"). Templates live in admin_settings (seeded by migration 20261204010000_offer_regret_wording,
 * editable on Admin > Settings); these defaults apply only while a row is missing. Pure - unit tested in
 * tests/offerRegretWording.test.ts.
 *
 * Placeholders: {utility} {party} {enquiryRef} {reason} {date}. Unknown / empty placeholders print as
 * "-" for {utility} (never a blank "by ."), else are removed.
 */

export const WORDING_KEYS = {
  lineClause: 'OFFER_STA_LINE_TEXT',
  termLabel: 'OFFER_STA_TERM_LABEL',
  termText: 'OFFER_STA_TERM_TEXT',
  regretLine: 'OFFER_REGRET_LINE_TEXT',
  regretSubject: 'REGRET_LETTER_SUBJECT',
  regretBody1: 'REGRET_LETTER_BODY1',
  regretBody2: 'REGRET_LETTER_BODY2',
  regretBody3: 'REGRET_LETTER_BODY3',
} as const;

export type WordingKey = keyof typeof WORDING_KEYS;
export type Wording = Record<WordingKey, string>;

export const DEFAULT_WORDING: Wording = {
  lineClause: 'Subject to approval of drawing / QAP by {utility}',
  termLabel: 'Subject to approval :',
  termText:
    'Items marked "Subject to approval" are offered subject to approval of our drawing / QAP by {utility}. Price and delivery period will be confirmed on receipt of the approval; delivery will be counted from the date of approval.',
  regretLine: 'Regret - not quoted',
  regretSubject: 'Regret against your enquiry {enquiryRef}',
  regretBody1: 'We thank you for your enquiry {enquiryRef} and for considering us for your requirement.',
  regretBody2: 'After careful review, we regret that we are unable to submit our offer against this enquiry. Reason: {reason}.',
  regretBody3: 'We value our association with you and look forward to the opportunity of serving you against your future requirements.',
};

/** Settings map (admin_settings key -> value) to wording, defaults where missing / blank. */
export function wordingFrom(settings: Record<string, string | null | undefined>): Wording {
  const out = { ...DEFAULT_WORDING };
  for (const k of Object.keys(WORDING_KEYS) as WordingKey[]) {
    const v = String(settings[WORDING_KEYS[k]] ?? '').trim();
    if (v) out[k] = v;
  }
  return out;
}

export function fillTemplate(t: string, vars: Partial<Record<'utility' | 'party' | 'enquiryRef' | 'reason' | 'date', string | null>>): string {
  return t
    .replace(/\{(\w+)\}/g, (_, k: string) => {
      const v = String((vars as Record<string, string | null | undefined>)[k] ?? '').trim();
      if (v) return v;
      return k === 'utility' ? 'the utility' : '';
    })
    .replace(/\s+([.,;:])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * The party-facing reason from enquiry_intakes.outcome_note ("<reason> – <user> yyyy-mm-dd"): the
 * stamp is cut off; automatic notes ("Auto: our reply regretted it – ...") are not a reason to print.
 */
export function regretReason(outcomeNote: string | null | undefined): string | null {
  const t = String(outcomeNote ?? '')
    .replace(/\s+–\s+[^–]*\d{4}-\d{2}-\d{2}\s*$/, '')
    .trim();
  if (!t || /^Auto:/i.test(t)) return null;
  return t;
}

export type ApprovalMark = 'SUBJECT_TO_APPROVAL' | 'REGRET';

export interface ItemApprovalInput {
  itemId: number;
  /** Choice recorded on the enquiry's pre-approved drawing options (null = none). */
  choice: string | null;
  /** The item is flagged: state-specific mandatory utility and no pre-approved drawing option. */
  flagged: boolean;
}

/**
 * Per offer line: "Subject to approval" when the user picked it, or the item is flagged and no other
 * choice (approved drawing / new BOM / regret) was made; "Regret" when the user picked regret.
 */
export function approvalMarks(items: ItemApprovalInput[]): Map<number, ApprovalMark> {
  const m = new Map<number, ApprovalMark>();
  for (const i of items) {
    if (i.choice === 'REGRET') m.set(i.itemId, 'REGRET');
    else if (i.choice === 'SUBJECT_TO_APPROVAL' || (i.flagged && !i.choice)) m.set(i.itemId, 'SUBJECT_TO_APPROVAL');
  }
  return m;
}
