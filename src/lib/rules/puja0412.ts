/**
 * Business rules decided by Puja on 04-12-2026 (M14 mail "full instructions R44–R92",
 * Minmoy_Instructions_Sections_1-57_04-12-2026.md). Pure functions: every number comes from the caller
 * (Costing Master rows MACHINE_ISSUE / CONSUMABLE_MOQ, PO rates), never a constant here.
 */

const r2 = (n: number) => Math.round(n * 100) / 100;

// ---------------------------------------------------------------- R51 old stock used without an indent

export interface OldStockCharge {
  /** Rate the current order is charged (₹/kg): the lower of today's cost and the lot's old PO rate. */
  chargeRate: number;
  chargeRs: number;
  /** Old PO rate higher: (old − today) × kg, booked as scrap cost on the order AND indent the lot was first bought for. */
  scrapToFirstOrderRs: number;
  /** Old PO rate lower: (today − old) × kg, the saving that stays with the current order. */
  savingToCurrentRs: number;
}

/**
 * R51: a lot bought for another order (or free) put on a card of an order with no indent line for it.
 * todayRate = latest approved PO rate of the section, else the Costing Master rate of the day.
 */
export function oldStockCharge(kg: number, oldPoRate: number, todayRate: number): OldStockCharge {
  if (!(kg >= 0) || !(oldPoRate >= 0) || !(todayRate >= 0)) throw new Error('kg and rates must be non-negative numbers');
  const chargeRate = Math.min(oldPoRate, todayRate);
  return {
    chargeRate,
    chargeRs: r2(kg * chargeRate),
    scrapToFirstOrderRs: oldPoRate > todayRate ? r2((oldPoRate - todayRate) * kg) : 0,
    savingToCurrentRs: oldPoRate < todayRate ? r2((todayRate - oldPoRate) * kg) : 0,
  };
}

// ---------------------------------------------------------------- R84 machine problem deadlines

export type IssuePriority = 'P1' | 'P2' | 'P3';
export interface IssueLimits {
  p1AssessMin: number;
  p1FixMin: number;
  p2AssessMin: number;
  p3FixDays: number;
}
export interface Shift {
  /** Shift end on the day the problem was raised (ISO). */
  endAt: string;
}

/**
 * Deadlines of a machine problem (R84): P1 stopped – assess / fix within minutes; P2 running with a
 * problem – assess within minutes, fix by the end of the same shift; P3 minor – assess within the
 * same shift, fix within days.
 */
export function issueDeadlines(priority: IssuePriority, raisedAt: string, shift: Shift, lim: IssueLimits): { assessBy: string; fixBy: string } {
  const t = Date.parse(raisedAt);
  const end = Date.parse(shift.endAt);
  if (Number.isNaN(t) || Number.isNaN(end)) throw new Error('raisedAt / shift end must be dates');
  const iso = (ms: number) => new Date(ms).toISOString();
  const min = 60_000;
  if (priority === 'P1') return { assessBy: iso(t + lim.p1AssessMin * min), fixBy: iso(t + lim.p1FixMin * min) };
  if (priority === 'P2') return { assessBy: iso(t + lim.p2AssessMin * min), fixBy: iso(Math.max(end, t)) };
  return { assessBy: iso(Math.max(end, t)), fixBy: iso(t + lim.p3FixDays * 24 * 60 * min) };
}

/** Which step is late now: escalate Satya, then Puja (trigger hierarchy). */
export function issueLate(d: { assessBy: string; fixBy: string }, assessedAt: string | null, closedAt: string | null, now: string): 'ASSESS_LATE' | 'FIX_LATE' | null {
  const n = Date.parse(now);
  if (!closedAt && n > Date.parse(d.fixBy)) return 'FIX_LATE';
  if (!assessedAt && n > Date.parse(d.assessBy)) return 'ASSESS_LATE';
  return null;
}

// ---------------------------------------------------------------- R82 consumable MOQ

export interface MoqLimits {
  moqMonths: number;
  reorderWeeks: number;
  deviationPct: number;
}

/**
 * R82: use per 100 MT = qty bought over the period ÷ (average MT per month × months) × 100;
 * MOQ = MOQ_MONTHS of need at the planned monthly load; reorder level = REORDER_WEEKS of need.
 */
export function consumableMoq(qtyBought: number, months: number, avgMtPerMonth: number, plannedMtPerMonth: number, lim: MoqLimits) {
  if (!(months > 0) || !(avgMtPerMonth > 0)) return { usePer100Mt: null, moq: null, reorderLevel: null };
  const usePer100Mt = (qtyBought / (avgMtPerMonth * months)) * 100;
  const monthly = (usePer100Mt * plannedMtPerMonth) / 100;
  return {
    usePer100Mt: r2(usePer100Mt),
    moq: Math.max(1, Math.ceil(monthly * lim.moqMonths)),
    reorderLevel: Math.max(1, Math.ceil((monthly * lim.reorderWeeks * 7) / 30)),
  };
}

/** Satya may adjust an MOQ; more than DEVIATION_PCT away from the formula needs Puja's approval. */
export function moqChangeNeedsApproval(formulaMoq: number, newMoq: number, lim: MoqLimits): boolean {
  if (!(formulaMoq > 0)) return true;
  return (Math.abs(newMoq - formulaMoq) / formulaMoq) * 100 > lim.deviationPct;
}
