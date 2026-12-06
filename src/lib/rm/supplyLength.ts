/**
 * Supplier length steps at RM receipt (Puja 06-12-2026, Aanchal receipts 04/05-12): the regular suppliers cut custom
 * lengths only in steps of exec_settings RM_SUPPLY_STEP_MM (default 100 mm). The ordered length is first rounded UP
 * to that step, then the +tolerance applies: 5510 mm against an ordered 5496 mm is OK (5500 + 10, within +20 / +30).
 * Below the ORDERED length is still short (no negative tolerance). Pure module.
 */

/** Used only when exec_settings has no RM_SUPPLY_STEP_MM row (same value as the seed). */
export const RM_SUPPLY_STEP_FALLBACK_MM = 100;

export type SupplyLengthStatus = 'OK' | 'SHORT' | 'OVER_TOL';

export interface SupplyLengthVerdict {
  status: SupplyLengthStatus;
  /** Ordered length rounded up to the supplier step (= ordered when the step is off). */
  steppedMm: number;
  /** Received − ordered (mm); negative = short. */
  diffMm: number;
  /** Length above stepped + tolerance (mm), 0 when within. */
  overMm: number;
}

/** Ordered length rounded up to the supplier's step (0 / negative step = off). */
export function steppedLength(orderedMm: number, stepMm: number): number {
  if (!(stepMm > 0) || !(orderedMm > 0)) return orderedMm;
  return Math.ceil(orderedMm / stepMm) * stepMm;
}

/** OK / SHORT (below the ordered length) / OVER_TOL (above the ordered length rounded to the step + the plus tolerance). */
export function supplyLengthStatus(orderedMm: number, measuredMm: number, tolPlusMm: number, stepMm = 0): SupplyLengthVerdict {
  const steppedMm = steppedLength(orderedMm, stepMm);
  const diffMm = measuredMm - orderedMm;
  if (measuredMm < orderedMm) return { status: 'SHORT', steppedMm, diffMm, overMm: 0 };
  const overMm = Math.max(0, measuredMm - (steppedMm + Math.max(0, tolPlusMm)));
  return { status: overMm > 0 ? 'OVER_TOL' : 'OK', steppedMm, diffMm, overMm };
}

/** Text of a lot's length state: "Over length +300 mm" / "Short −15 mm" / "OK (+14 mm)". */
export function supplyLengthText(v: SupplyLengthVerdict): string {
  if (v.status === 'SHORT') return `Short −${Math.abs(v.diffMm)} mm`;
  if (v.status === 'OVER_TOL') return `Over length +${v.diffMm} mm`;
  return v.diffMm ? `OK (+${v.diffMm} mm)` : 'OK';
}

/** Offcut of an over-length lot (excess over the ordered length): metres and standard kg. */
export function offcutOf(o: { orderedMm: number; measuredMm: number; nos: number; kgPerM: number | null }): { mm: number; metres: number; kg: number | null } {
  const mm = Math.max(0, o.measuredMm - o.orderedMm);
  const metres = Math.round(((mm * o.nos) / 1000) * 1000) / 1000;
  return { mm, metres, kg: o.kgPerM ? Math.round(metres * o.kgPerM * 1000) / 1000 : null };
}
