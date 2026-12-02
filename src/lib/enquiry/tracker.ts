// Enquiry tracker step dates (Puja 01-12-2026, E6): received -> docket created -> BOM ready -> costed
// (draft ready) -> approved -> sent, with the days spent in each step. Pure (tests/enquiryTracker.test.ts).
// Dates are derived from the records (dockets, item_boms, item_costings, quotation_snapshots, offer_sends):
// a step is reached when EVERY item of the docket has reached it (the date of the last item).

export const STEPS = ['received', 'docket', 'bom', 'costed', 'approved', 'sent'] as const;
export type Step = (typeof STEPS)[number];
export const STEP_LABEL: Record<Step, string> = { received: 'Received', docket: 'Docket', bom: 'BOM ready', costed: 'Costed', approved: 'Approved', sent: 'Sent' };

export type StepDates = Record<Step, string | null>;

const day = (s: string) => Date.parse(`${s.slice(0, 10)}T00:00:00Z`);

/** Date (yyyy-mm-dd) all items reached a step: the latest of each item's first date; null if an item has none. */
export function allItemsDate(itemIds: number[], rows: { itemId: number; at: Date | string }[]): string | null {
  if (!itemIds.length) return null;
  let last: string | null = null;
  for (const id of itemIds) {
    const first = rows
      .filter((r) => r.itemId === id)
      .map((r) => (typeof r.at === 'string' ? r.at : r.at.toISOString()).slice(0, 10))
      .sort()[0];
    if (!first) return null;
    if (!last || first > last) last = first;
  }
  return last;
}

/**
 * Days in each step: from the step's date to the next reached step's date (or to today while it is the
 * current step). Null for a step not reached. Out-of-order dates (e.g. a docket made before the mail
 * was read) count as 0.
 */
export function stepDays(d: StepDates, today: string): Record<Step, number | null> {
  const out = {} as Record<Step, number | null>;
  STEPS.forEach((s, i) => {
    const at = d[s];
    if (!at) {
      out[s] = null;
      return;
    }
    const next = STEPS.slice(i + 1).map((x) => d[x]).find((x): x is string => !!x);
    // The last reached step (sent = the end): sent has no duration.
    if (s === 'sent') {
      out[s] = null;
      return;
    }
    const end = next ?? today;
    out[s] = Math.max(0, Math.round((day(end) - day(at)) / 86400000));
  });
  return out;
}

/** The current step (last one reached). */
export function currentStep(d: StepDates): Step | null {
  for (let i = STEPS.length - 1; i >= 0; i--) if (d[STEPS[i]]) return STEPS[i];
  return null;
}
