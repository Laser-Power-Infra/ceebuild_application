// Dormant open orders (Puja 01-12-2026, checklist item 24: "33 open orders with no movement for months –
// confirm live, short-closed or cancelled"). Pure logic.
//
// An open order is dormant when nothing happened on it for `days` days: no production, movement,
// galvanising, inspection or dispatch (app and legacy). The clock starts at the latest of the last
// activity, the PO date and the last "Live" confirmation, so a confirmed order drops off the list until it
// has been idle again for `days` days.

export type ReviewDecision = 'LIVE' | 'SHORT_CLOSED' | 'CANCELLED';
export const REVIEW_DECISIONS: readonly ReviewDecision[] = ['LIVE', 'SHORT_CLOSED', 'CANCELLED'];
export const REVIEW_LABEL: Record<ReviewDecision, string> = { LIVE: 'Live', SHORT_CLOSED: 'Short-closed', CANCELLED: 'Cancelled' };
export const isReviewDecision = (v: unknown): v is ReviewDecision => typeof v === 'string' && (REVIEW_DECISIONS as readonly string[]).includes(v);

const dayMs = 86_400_000;
const toDay = (d: string) => Date.parse(`${d.slice(0, 10)}T00:00:00Z`);

export interface DormantInput {
  poDate: string | null;
  lastActivity: string | null;
  lastReview: { decision: ReviewDecision; on: string } | null;
}

export interface DormantResult {
  /** Date the idle clock starts from. */
  since: string | null;
  idleDays: number | null;
  dormant: boolean;
  /** Closed by a review decision (short-closed / cancelled): never dormant. */
  closedByReview: boolean;
}

export function dormancy(i: DormantInput, today: string, days: number): DormantResult {
  if (i.lastReview && i.lastReview.decision !== 'LIVE') return { since: null, idleDays: null, dormant: false, closedByReview: true };
  const dates = [i.lastActivity, i.poDate, i.lastReview?.on ?? null].filter((d): d is string => !!d).map((d) => d.slice(0, 10));
  if (!dates.length) return { since: null, idleDays: null, dormant: false, closedByReview: false };
  const since = dates.sort().at(-1)!;
  const idle = Math.floor((toDay(today) - toDay(since)) / dayMs);
  return { since, idleDays: idle, dormant: idle >= days, closedByReview: false };
}

/** Latest of a list of yyyy-mm-dd (or ISO) dates, ignoring blanks. */
export function latestDate(...d: (string | null | undefined)[]): string | null {
  const v = d.filter((x): x is string => !!x).map((x) => x.slice(0, 10)).sort();
  return v.length ? v[v.length - 1] : null;
}
