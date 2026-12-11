// Bought-out <-> fabricated switch of one BOM row (rule 225, Puja 11-12-2026: "change JB-3 (PT junction box post) from
// bought-out to fabricated"). Stored on the row's raw JSON under FAB_OVERRIDE_KEY by the BOM row action (src/modules/bom/
// server/rowScope.ts) and read FIRST by every bought-out test (isBoughtOut / isNotFabricated in src/lib/bom/checks.ts,
// isBoughtOutPiece in src/lib/drawingmap/notMapped.ts, isBoughtOutLine in src/lib/drawingmap/partDrawingsJob.ts, the
// assembly drawings) – so a switched row is planned, indented, cut and drawn (or not) everywhere the same way.
// No imports: the lowest layer of the bought-out tests.

export const FAB_OVERRIDE_KEY = 'fabOverride';
export type FabOverride = 'FABRICATED' | 'BOUGHT_OUT';

/** The stored override of a row ('FABRICATED' / 'BOUGHT_OUT'), from its raw JSON or the bare value (SQL raw->>'fabOverride'). */
export function fabOverrideOf(rawOrValue: unknown): FabOverride | null {
  const v = rawOrValue && typeof rawOrValue === 'object' ? (rawOrValue as Record<string, unknown>)[FAB_OVERRIDE_KEY] : rawOrValue;
  const s = String(v ?? '').trim().toUpperCase();
  return s === 'FABRICATED' || s === 'BOUGHT_OUT' ? s : null;
}
