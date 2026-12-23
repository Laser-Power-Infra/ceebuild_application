// Executed qty / value of an order (Puja 06-12-2026, "Executed orders + Unbilled dispatch check" point 1):
// executed = the Tally sales invoices mapped to the order (tl_order_links, tl_table 'tl_sales', sales <-> order map).
// App dispatch entries / gate-sheet OUT no longer count as executed by themselves – they are "material out" and are
// checked against the bills on the Unbilled dispatch list. Material that went out before the first Tally sales voucher
// loaded (Tally data starts 01-04-2025) has no invoice in the app: that part still counts from the dispatch records,
// shown as such. When no Tally sales are loaded at all, executed falls back to the dispatch records with the source
// "Tally sales not loaded" (never a silent 0). Pure; tests in tests/unbilledDispatch.test.ts.

export interface ExecutedInput {
  /** First Tally sales voucher date loaded (null = Tally sales not loaded). */
  tallyFrom: string | null;
  /** kg of the Tally sales invoices mapped to the order (shares applied, credit notes excluded). */
  tallyKg: number | null;
  /** kg dispatched (app or legacy sheet, whichever is higher) before tallyFrom. */
  preTallyOutKg: number | null;
  /** kg dispatched from the app dispatch entries / legacy sheet (all dates). */
  outKg: number | null;
  /** Mapped Tally invoice lines billed in SET / NOS (no weight on the bill). */
  unweighedLines?: number | null;
}

export type ExecutedSource = 'TALLY_SETS' | 'TALLY' | 'TALLY_AND_PRE' | 'PRE_TALLY' | 'OUT_NO_TALLY' | 'NONE';
export const EXECUTED_SOURCE_LABEL: Record<ExecutedSource, string> = {
  TALLY: 'Tally invoices',
  TALLY_SETS: 'Tally invoices in SET / NOS – weight from the dispatch records',
  TALLY_AND_PRE: 'Tally invoices + dispatches before Tally data',
  PRE_TALLY: 'Dispatches before Tally data',
  OUT_NO_TALLY: 'Dispatch records – Tally sales not loaded',
  NONE: 'No Tally invoice mapped',
};

export function executedOf(x: ExecutedInput): { kg: number; source: ExecutedSource; label: string } {
  const pos = (n: number | null | undefined) => Math.max(0, n ?? 0);
  if (!x.tallyFrom) {
    const kg = pos(x.outKg);
    const source: ExecutedSource = kg > 0 ? 'OUT_NO_TALLY' : 'NONE';
    return { kg, source, label: EXECUTED_SOURCE_LABEL[source] };
  }
  const t = pos(x.tallyKg);
  const pre = pos(x.preTallyOutKg);
  // Billed in SET / NOS (Puja 23-12-2026, UA25Y-00013): the bill has no kg, so the weight that went out is taken from
  // the dispatch records of the order – never a 0 for an order that is billed, never an estimated weight.
  if (pos(x.unweighedLines) > 0 && pos(x.outKg) > t + pre) return { kg: pos(x.outKg), source: 'TALLY_SETS', label: EXECUTED_SOURCE_LABEL.TALLY_SETS };
  const source: ExecutedSource = t > 0 && pre > 0 ? 'TALLY_AND_PRE' : t > 0 ? 'TALLY' : pre > 0 ? 'PRE_TALLY' : 'NONE';
  return { kg: t + pre, source, label: EXECUTED_SOURCE_LABEL[source] };
}
