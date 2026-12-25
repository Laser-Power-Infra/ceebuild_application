// Pure rules for offer validity and BOM changes after an offer (Puja 25-12-2026, voice rule discussion).

export type ChangeAskedBy = 'PARTY' | 'OUR_SIDE';
export type ChangeOutcome = 'UNCHANGED' | 'KEPT_WITH_SAVINGS' | 'APPROVAL' | 'EXPIRED';

/** Offer validity in days: exec_settings OFFER_VALIDITY_DAYS, never more than a week ("ek hafte se upar nahi"). */
export const OFFER_VALIDITY_MAX_DAYS = 7;
export function offerValidityDays(v: string | number | null | undefined): number {
  const n = Math.floor(Number(v));
  if (!Number.isFinite(n) || n <= 0) return OFFER_VALIDITY_MAX_DAYS;
  return Math.min(n, OFFER_VALIDITY_MAX_DAYS);
}

/** Last valid day (IST, YYYY-MM-DD) of an offer sent at `sentAt`. */
export function offerValidTill(sentAt: Date, days: number): string {
  const ist = new Date(sentAt.getTime() + 5.5 * 3600000);
  ist.setUTCDate(ist.getUTCDate() + days);
  return ist.toISOString().slice(0, 10);
}

/** Printed term on the offer. */
export const validityTermText = (days: number) => `${days} days from the date of this offer.`;

/**
 * Our-side BOM change after an offer: expired offer = nothing to the party; VA still >= minimum = unchanged (logged);
 * the free stock / offcut savings bring it back to the minimum = kept, those rows reserved for the offer; else approval.
 */
export function decideChangeOutcome(i: { vaPct: number | null; vaWithSavingsPct: number | null; minVaPct: number; offerValid: boolean }): ChangeOutcome {
  if (!i.offerValid) return 'EXPIRED';
  if (i.vaPct !== null && i.vaPct >= i.minVaPct) return 'UNCHANGED';
  if (i.vaWithSavingsPct !== null && i.vaWithSavingsPct >= i.minVaPct) return 'KEPT_WITH_SAVINGS';
  return 'APPROVAL';
}
