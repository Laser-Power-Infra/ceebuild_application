// Client BOM sheets that list every mark of a project with a quantity column (Puja 25-12-2026, WB PM PK-09 "LT & HT_Final"
// sheet: 94 rows, quantity filled only for the marks of this PO). A marked row with quantity 0 / blank is NOT in this
// order – it is kept as scope removed (never flagged, never indented); a following unmarked row (welded part of an
// assembly) goes with its marked parent. Applied only when the sheet has at least one row with a quantity.

export interface ScopeRow {
  markNo: string | null;
  totalQty: number | null;
  qtyPerSet: number | null;
  sets: number | null;
}

export const SHEET_SCOPE_NOTE = 'Not in this order – quantity 0 / blank in the client BOM sheet';

/** Index set of rows out of scope (empty when no row has a quantity, i.e. the sheet is not a project mark list). */
export function outOfScopeRows(rows: ScopeRow[]): Set<number> {
  const qty = (r: ScopeRow) => r.totalQty ?? (r.qtyPerSet !== null && r.sets !== null ? r.qtyPerSet * r.sets : null);
  const out = new Set<number>();
  if (!rows.some((r) => (qty(r) ?? 0) > 0)) return out;
  let parentOut = false;
  rows.forEach((r, i) => {
    const q = qty(r);
    if (r.markNo && r.markNo.trim()) {
      parentOut = !(q !== null && q > 0);
      if (parentOut) out.add(i);
    } else if (parentOut && !(q !== null && q > 0)) out.add(i);
  });
  return out;
}

/** AI-read PO BOM: identical rows (same mark, section, length, qty per set) read twice are kept once. */
export function dedupePieces<T extends { markNo: string | null; section: string | null; lengthMm: number | null; qtyPerSet: number | null; structure?: string | null }>(rows: T[]): T[] {
  const seen = new Set<string>();
  return rows.filter((r) => {
    const k = [r.structure ?? '', r.markNo ?? '', (r.section ?? '').toUpperCase().replace(/\s+/g, ''), r.lengthMm ?? '', r.qtyPerSet ?? ''].join('|');
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/**
 * Sets when nothing prints them (PO / MC / BOM give only the weight, e.g. WB AJ26Y-00011 = 77.54 MT): PO kg ÷ BOM kg per
 * set, rounded down to whole sets – marked "Derived". Null when the PO is not a single weight line or kg per set is 0.
 */
export function derivedSets(poKg: number | null, kgPerSet: number): number | null {
  if (!poKg || poKg <= 0 || !(kgPerSet > 0)) return null;
  const n = Math.floor(poKg / kgPerSet + 1e-9);
  return n > 0 ? n : null;
}
