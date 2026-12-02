/**
 * Expected completion date history + projected inspection readiness (Puja, M14 mails 28-11 §1 and
 * 01-12 19:31; GAPS_m14 WP1 / WP5). Pure functions (no DB) - unit tested in tests/completionReadiness.test.ts.
 *
 * Projected readiness of a lot for the client inspection:
 *   - RM still to come (the forecast has an RM stage): RM date (the supplier's - Aanchal's - promised
 *     date, else the default RM lead) + the factory lead (Satya needs 20-25 days after material receipt,
 *     min / max in completion_date_settings);
 *   - RM in: the end of the stage just before "Inspection" in the cockpit forecast (production or
 *     galvanising), i.e. when the pieces are ready to offer.
 *   - No inspection stage left (not required, or the balance is inspected): no projection.
 * "Call due" = earliest projected readiness - the order's inspection lead days (else the default).
 */
import { addDays, daysBetween, type ForecastStage } from './forecast';

export interface ReadinessSettings {
  factoryLeadMinDays: number;
  factoryLeadMaxDays: number;
}

export const DEFAULT_READINESS_SETTINGS: ReadinessSettings = { factoryLeadMinDays: 20, factoryLeadMaxDays: 25 };

export interface ForecastStepLike {
  stage: ForecastStage | string;
  end: string;
}

export interface ProjectedReadiness {
  /** Earliest projected readiness (yyyy-mm-dd) - the call is due from this date less the lead. */
  readyFrom: string;
  /** Latest projected readiness (= readyFrom when taken from the forecast). Pre-filled in a new call. */
  readyTo: string;
  basis: 'RM' | 'FORECAST';
  note: string;
}

export function projectReadiness(steps: ForecastStepLike[], today: string, cfg: ReadinessSettings = DEFAULT_READINESS_SETTINGS): ProjectedReadiness | null {
  const i = steps.findIndex((s) => s.stage === 'Inspection');
  if (i < 0) return null;
  const rm = steps.find((s) => s.stage === 'RM');
  const lo = Math.max(0, Math.round(Math.min(cfg.factoryLeadMinDays, cfg.factoryLeadMaxDays)));
  const hi = Math.max(lo, Math.round(cfg.factoryLeadMaxDays));
  if (rm) {
    return {
      readyFrom: addDays(rm.end, lo),
      readyTo: addDays(rm.end, hi),
      basis: 'RM',
      note: `RM expected ${rm.end} + factory ${lo === hi ? lo : `${lo}–${hi}`} days`,
    };
  }
  const before = i > 0 ? steps[i - 1] : null;
  const ready = before ? (before.end > today ? before.end : today) : today;
  return { readyFrom: ready, readyTo: ready, basis: 'FORECAST', note: before ? `end of ${before.stage} in the forecast` : 'ready now (only inspection left)' };
}

/** Date the inspection call should go out: readiness - lead days. */
export function callDueDate(readyFrom: string, leadDays: number): string {
  return addDays(readyFrom, -Math.max(0, Math.round(leadDays)));
}

export interface SnapshotPoint {
  snapDate: string;
  forecastDate: string;
  dueDate: string | null;
  slipDays: number | null;
  stage: string | null;
}

export interface ShiftPoint extends SnapshotPoint {
  /** Days the forecast moved since the previous snapshot shown (positive = later); null for the first. */
  shiftDays: number | null;
}

/**
 * The days on which the expected date moved (first snapshot, every change, and the latest), oldest
 * first; `minShiftDays` hides moves smaller than that (0 / 1 = every change).
 */
export function forecastShifts(points: SnapshotPoint[], minShiftDays = 1): ShiftPoint[] {
  const sorted = [...points].sort((a, b) => a.snapDate.localeCompare(b.snapDate));
  const out: ShiftPoint[] = [];
  let last: SnapshotPoint | null = null;
  for (const p of sorted) {
    if (!last) {
      out.push({ ...p, shiftDays: null });
      last = p;
      continue;
    }
    const shift = daysBetween(last.forecastDate, p.forecastDate);
    if (Math.abs(shift) >= Math.max(1, minShiftDays) || p.dueDate !== last.dueDate) {
      out.push({ ...p, shiftDays: shift });
      last = p;
    }
  }
  const latest = sorted[sorted.length - 1];
  if (latest && out[out.length - 1]?.snapDate !== latest.snapDate) out.push({ ...latest, shiftDays: daysBetween(last!.forecastDate, latest.forecastDate) });
  return out;
}

/**
 * True when the client has been told a revised date that covers the current forecast, so the cockpit
 * action "inform client of revised date" is closed. It re-opens when the forecast slips past the told date.
 */
export function revisedDateCovers(told: string | null | undefined, forecast: string): boolean {
  return !!told && told >= forecast;
}
