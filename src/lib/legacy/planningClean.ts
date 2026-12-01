// Planning register (S4, BOM AGAINST PLANING) clean-up rules – Puja 01-12-2026 (M-list):
//  1. Formula-residue rows (the sheet's formulas copied down below the register: no planning no, no item,
//     no qty – only blanks, zeros, #N/A, #REF!) are EXCLUDED: kept as-is in lg_row with a reason, never shown
//     in an lg_* view, a difference rule or the app planning import.
//  2. Repeated planning lines (same planning no + PO + mark + item + member + section + length + qty, e.g.
//     CPL0000001 / BW25Y-00006 mark 8ABCL-1, 2,200 pcs on 45 lines with BOM SL NO 1–45): the first line is kept,
//     the others are marked duplicate of it and ignored by the planning / indent / pending figures.
// Pure: no DB.

const ERROR_TOKENS = new Set(['#N/A', '#REF!', '#VALUE!', '#DIV/0!', '#NAME?', '#NUM!', '#NULL!', '#ERROR!', 'N/A']);

/** Blank, a zero ("0", "0.000", "-") or a spreadsheet error: what a formula leaves in an empty row. */
export function isResidueCell(v: unknown): boolean {
  const s = v === null || v === undefined ? '' : String(v).trim();
  if (s === '' || s === '-' || ERROR_TOKENS.has(s.toUpperCase())) return true;
  return /^[-+]?0*(\.0*)?$/.test(s) && /0/.test(s);
}

/** A row that is only leftover formulas: every cell blank / zero / #N/A / #REF!. */
export const isFormulaResidue = (values: unknown[]) => values.every(isResidueCell);

export const EXCLUDE_FORMULA_RESIDUE = 'FORMULA_RESIDUE';
export const EXCLUDE_NO_PLANNING_NO = 'NO_PLANNING_NO';
export const EXCLUSION_LABELS: Record<string, string> = {
  [EXCLUDE_FORMULA_RESIDUE]: 'Formula residue row (no planning no / item / qty – only blanks, zeros, #N/A, #REF!)',
  [EXCLUDE_NO_PLANNING_NO]: 'No PLANING NO (cancelled / unplanned line, cannot be linked to a planning lot)',
};

/** Column index by header text (trimmed, case-insensitive, exact). The LAST "PLANING NO" is the real one. */
export function headerIndex(header: string[], name: string, last = false): number {
  const want = name.trim().toUpperCase();
  const idx = header.map((h, i) => (String(h ?? '').trim().toUpperCase() === want ? i : -1)).filter((i) => i >= 0);
  if (!idx.length) return -1;
  return last ? idx[idx.length - 1] : idx[0];
}

/**
 * Exclusion reason for one S4 row, or null when the row is kept.
 * Formula residue first; a row with data but no PLANING NO is excluded too (it cannot be linked) –
 * both are the rows below / outside the register that Puja counted as 874 on 30-11.
 */
export function s4Exclusion(header: string[], values: unknown[]): string | null {
  if (isFormulaResidue(values)) return EXCLUDE_FORMULA_RESIDUE;
  const i = headerIndex(header, 'PLANING NO', true);
  if (i >= 0 && String(values[i] ?? '').trim() === '') return EXCLUDE_NO_PLANNING_NO;
  return null;
}

/** Exclusion rules a manifest source can name ("exclude": ["formula_residue"]). */
export type ExclusionRule = 'formula_residue';
export function exclusionFor(rules: ExclusionRule[] | undefined, header: string[], values: unknown[]): string | null {
  if (!rules?.length) return null;
  if (rules.includes('formula_residue')) return s4Exclusion(header, values);
  return null;
}

// ------------------------------------------------------------------ duplicates

export interface PlanningLineKeyFields {
  planningNo: string | null;
  poNumber: string | null;
  markNo: string | null;
  item: string | null;
  member: string | null;
  section: string | null;
  lengthMm: string | number | null;
  qtyPerSet: string | number | null;
  sets: string | number | null;
  reqNos: string | number | null;
}

const txt = (s: string | null | undefined) => String(s ?? '').replace(/\s+/g, ' ').trim().toUpperCase();
const num = (v: string | number | null | undefined) => {
  if (v === null || v === undefined || String(v).trim() === '') return '';
  const n = Number(String(v).replace(/,/g, ''));
  return Number.isFinite(n) ? String(Math.round(n * 1000) / 1000) : txt(String(v));
};

/**
 * Duplicate key: planning no + PO + mark + item + member + section + length + qty per set + sets + required
 * nos. BOM SL NO is NOT in the key – the repeats carry running BOM SL NOs (1, 2, 3 …) for the same line.
 * Null when there is no planning no (such rows are excluded, never deduplicated).
 */
export function planningDupKey(f: PlanningLineKeyFields): string | null {
  if (!txt(f.planningNo)) return null;
  return [txt(f.planningNo), txt(f.poNumber), txt(f.markNo).replace(/\s+/g, ''), txt(f.item), txt(f.member), txt(f.section).replace(/\s+/g, ''), num(f.lengthMm), num(f.qtyPerSet), num(f.sets), num(f.reqNos)].join('|');
}

/**
 * Keep the first row of each key (rows must come in sheet order), mark the others duplicate of it.
 * Returns id -> id of the kept row, for the duplicates only.
 */
export function findDuplicates<T extends { id: number | bigint }>(rows: T[], keyOf: (r: T) => string | null): Map<T['id'], T['id']> {
  const first = new Map<string, T['id']>();
  const dup = new Map<T['id'], T['id']>();
  for (const r of rows) {
    const k = keyOf(r);
    if (k === null) continue;
    const kept = first.get(k);
    if (kept === undefined) first.set(k, r.id);
    else dup.set(r.id, kept);
  }
  return dup;
}
