/**
 * "BOM already fully dispatched" (Puja 06-12-2026): the indent job never makes a new draft indent for an order whose
 * BOM weight is already dispatched. Dispatched = the highest of app dispatches, the legacy dispatch register and the
 * Tally sales linked to the order (sales <-> order mapping) – the same sources as Pending orders. Tolerance = the
 * reconciliation qty tolerance (recon_settings, default 1 %), never a constant. Pure (tested).
 */
export interface DispatchCover {
  bomKg: number;
  appKg: number;
  legacyKg: number;
  tallyKg: number;
}

export function dispatchedKg(c: DispatchCover): number {
  return Math.max(c.appKg || 0, c.legacyKg || 0, c.tallyKg || 0);
}

/** True when the BOM weight is dispatched within the tolerance (no BOM weight = never "fully dispatched"). */
export function bomFullyDispatched(c: DispatchCover, tolPct: number): boolean {
  if (!(c.bomKg > 0)) return false;
  return dispatchedKg(c) >= c.bomKg * (1 - Math.max(0, tolPct) / 100);
}

export function dispatchDoneNote(c: DispatchCover): string {
  const src = [c.appKg ? `app dispatches ${Math.round(c.appKg)} kg` : null, c.legacyKg ? `dispatch register ${Math.round(c.legacyKg)} kg` : null, c.tallyKg ? `Tally sales ${Math.round(c.tallyKg)} kg` : null].filter(Boolean).join(', ');
  return `BOM fully dispatched – no new indent: BOM ${Math.round(c.bomKg)} kg, dispatched ${Math.round(dispatchedKg(c))} kg (${src}).`;
}
