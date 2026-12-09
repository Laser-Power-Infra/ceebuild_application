// Pure helpers for a BOM revision that adds pieces to the current BOM (first use: Maintenance job HINGE_PARTS_OZ26826,
// Assam DTR fencing hinge parts, Puja 09-12-2026). Weights are STANDARD, never typed: flats / rounds / squares from
// the formula (W x t x 0.00785, d² x 0.00617, a² x 0.00785 kg/m), other sections from the section master. A typed
// kg / pc is only compared with the standard and reported.
import { keyStandard, pctDiff } from '@/lib/legacy/sectionWeights';

const r3 = (n: number) => Math.round(n * 1000) / 1000;

export interface AddPieceSpec {
  mark: string;
  /** Member / item name, e.g. "Hinge washer". */
  member: string;
  /** Where it goes, e.g. "welded with A1 (for the hinge)". */
  use: string;
  /** Section as written in the brief / BOM ("Flat 50x6", "MS RD 20"). */
  section: string;
  lengthMm: number;
  qtyPerSet: number;
  /** Typed kg per piece from the brief – compared only, never used. */
  typedKgPerPc?: number | null;
  /** Values to confirm, printed TO CONFIRM on the part drawing and kept on the BOM line. */
  toConfirm?: string[];
  remark?: string | null;
}

export interface StdKgm {
  kgPerM: number | null;
  /** "formula width x thk x 0.00785" / "section master" / "not found". */
  source: string;
  formulaKgm: number | null;
  /** Section master value vs the formula, % (null when either is missing). */
  masterDiffPct: number | null;
}

/** Standard kg/m of a section key: formula for flats / rounds / squares / plates, else the section master. */
export function standardKgm(sectionKey: string | null, masterKgm: number | null | undefined): StdKgm {
  const std = sectionKey ? keyStandard(sectionKey) : null;
  const master = masterKgm != null && masterKgm > 0 ? masterKgm : null;
  if (std?.formulaKgm) return { kgPerM: std.formulaKgm, source: `formula ${std.basis}`, formulaKgm: std.formulaKgm, masterDiffPct: pctDiff(master, std.formulaKgm) };
  if (master) return { kgPerM: master, source: `section master${std ? ` (${std.basis})` : ''}`, formulaKgm: null, masterDiffPct: null };
  return { kgPerM: null, source: 'not found – section not in the section master', formulaKgm: null, masterDiffPct: null };
}

export interface AddedPieceValues {
  qtyPerSet: number;
  sets: number;
  totalQty: number;
  kgPerM: number | null;
  unitWtKg: number | null;
  totalWtKg: number | null;
}

/** Quantities and standard weights of an added piece for an order of `sets` sets. */
export function addedPieceValues(spec: Pick<AddPieceSpec, 'lengthMm' | 'qtyPerSet'>, sets: number, kgPerM: number | null): AddedPieceValues {
  const totalQty = r3(spec.qtyPerSet * sets);
  const unitWtKg = kgPerM && spec.lengthMm > 0 ? r3((kgPerM * spec.lengthMm) / 1000) : null;
  return { qtyPerSet: spec.qtyPerSet, sets, totalQty, kgPerM, unitWtKg, totalWtKg: unitWtKg === null ? null : r3(unitWtKg * totalQty) };
}

/**
 * Typed kg / pc against the standard. Null = within the tolerance (BOM_CHECK WT_TOL_PCT from the Costing Master);
 * a missing tolerance compares at 3 decimals (any difference is reported).
 */
export function typedWeightFlag(typed: number | null | undefined, std: number | null, tolPct: number | null): string | null {
  if (typed == null || !(typed > 0)) return null;
  if (std === null) return `typed ${typed} kg/pc – no standard weight (section not found)`;
  const diff = pctDiff(typed, std);
  if (diff === null) return null;
  const over = tolPct === null ? r3(typed) !== r3(std) : Math.abs(diff) > tolPct;
  return over ? `typed ${typed} ≠ standard ${std} kg/pc (${diff > 0 ? '+' : ''}${diff} %) – section / length to confirm` : null;
}

export interface DiffRow {
  mark: string | null;
  section: string | null;
  lengthMm: number | null;
  qtyPerSet: number | null;
}

const rowKey = (r: DiffRow) => `${String(r.mark ?? '').trim().toUpperCase()}|${r.lengthMm ?? ''}`;
const same = (a: DiffRow, b: DiffRow) => String(a.section ?? '').toUpperCase() === String(b.section ?? '').toUpperCase() && (a.lengthMm ?? null) === (b.lengthMm ?? null) && Number(a.qtyPerSet ?? 0) === Number(b.qtyPerSet ?? 0);

/** BOM diff by mark + length: added / removed / changed rows and the unchanged count. */
export function bomDiff(oldRows: DiffRow[], newRows: DiffRow[]) {
  const olds = new Map<string, DiffRow[]>();
  for (const r of oldRows) olds.set(rowKey(r), [...(olds.get(rowKey(r)) ?? []), r]);
  const added: DiffRow[] = [];
  const changed: { from: DiffRow; to: DiffRow }[] = [];
  let unchanged = 0;
  for (const r of newRows) {
    const list = olds.get(rowKey(r));
    const hit = list?.shift();
    if (!hit) added.push(r);
    else if (same(hit, r)) unchanged++;
    else changed.push({ from: hit, to: r });
  }
  const removed = [...olds.values()].flat();
  return { added, removed, changed, unchanged };
}

/** Weight of one set: Σ total kg / sets per line (lines without sets or weight are left out). */
export function kgPerSet(rows: { totalWtKg: number | null; sets: number | null }[]): number {
  return r3(rows.reduce((s, r) => s + (r.totalWtKg && r.sets ? r.totalWtKg / r.sets : 0), 0));
}

/** Most common positive sets value of the BOM lines (the order's sets), null when none. */
export function orderSets(rows: { sets: number | null }[]): number | null {
  const n = new Map<number, number>();
  for (const r of rows) if (r.sets && r.sets > 0) n.set(r.sets, (n.get(r.sets) ?? 0) + 1);
  let best: number | null = null;
  for (const [v, c] of n) if (best === null || c > (n.get(best) ?? 0)) best = v;
  return best;
}
