// Freight master review (Puja 01-12-2026, Addendum 3): after each freight sync the lane rates are
// derived again; a costing whose freight lane / state rate has changed since it was made shows
// "Freight rate changed – re-cost?" with old vs new. Pure (tests/freightReview.test.ts).

import { laneOverrideOn, pickRate, type RateRow } from '@/lib/costing/calc';

export const FREIGHT_CHANGED_TEXT = 'Freight rate changed – re-cost?';

export interface FreightChange {
  kind: string;
  subject: string;
  oldRate: number;
  /** Rate in force today; null = the lane has no rate any more. */
  newRate: number | null;
  unit: string;
}

const FREIGHT_KINDS = new Set(['FREIGHT_LANE', 'FREIGHT_MT', 'FREIGHT_TRIP']);

/** The rate of a freight kind / subject in force on `date` (lane: valid Admin override first). */
export function currentFreightRate(rates: RateRow[], kind: string, subject: string, date: string): RateRow | null {
  if (kind === 'FREIGHT_LANE') {
    const ov = laneOverrideOn(rates, subject, date);
    if (ov) return ov;
    return pickRate(rates.filter((r) => !(r.kind === 'FREIGHT_LANE' && r.rateType === 'OVERRIDE')), 'FREIGHT_LANE', subject, date, false);
  }
  return pickRate(rates, kind as 'FREIGHT_MT' | 'FREIGHT_TRIP', subject, date, false);
}

/** Freight rates a costing used that differ (by more than Rs 0.5) from the rates in force today. */
export function freightChanges(used: { kind: string; subject: string; value: number; unit: string }[], rates: RateRow[], today: string): FreightChange[] {
  const out: FreightChange[] = [];
  const seen = new Set<string>();
  for (const u of used) {
    if (!FREIGHT_KINDS.has(u.kind)) continue;
    const k = `${u.kind}|${u.subject}`;
    if (seen.has(k)) continue;
    seen.add(k);
    const cur = currentFreightRate(rates, u.kind, u.subject, today);
    if (!cur || Math.abs(cur.value - u.value) > 0.5) out.push({ kind: u.kind, subject: u.subject, oldRate: u.value, newRate: cur ? cur.value : null, unit: u.unit });
  }
  return out;
}

export function freightChangeText(c: FreightChange[]): string | null {
  if (!c.length) return null;
  return `${FREIGHT_CHANGED_TEXT} ${c.map((x) => `${x.subject}: Rs ${x.oldRate.toLocaleString('en-IN')} -> ${x.newRate === null ? 'no rate' : `Rs ${x.newRate.toLocaleString('en-IN')}`} ${x.unit.replace('Rs/', '/')}`).join('; ')}`;
}
