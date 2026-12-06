// Section names the same everywhere (Puja 06-12-2026, point 2): "FT 75X40" = "ISMC 75x40", "FL 50X8" = "Flat 50x8",
// "L75X75X6" = "ISA75X75X6". Keys stored before the 28-11 key rules were never re-keyed, and every planner join is an
// exact key match. Pure planning for maintenance job SECTION_REKEY_0612 (tested): which stored key becomes which,
// which section master rows now share a key (merge), and which texts give no key / a key not in the master.
import { sectionKey, sectionKeyWithMaster, sectionMasterIndex, type SectionMasterIndex } from './parse';

/** A stored value with its row count (one table + column). */
export interface StoredKey {
  table: string;
  column: string;
  value: string;
  rows: number;
}

export interface KeyChange extends StoredKey {
  newKey: string;
}

export interface CannotMap extends StoredKey {
  key: string | null;
  why: string;
}

/**
 * A stored value is re-keyed only when it already looks like a key (upper-case letters / digits / dot): category
 * texts ("Steel / RM – Flat") and generic families without a size ("FLAT") are left alone.
 */
export const looksLikeKey = (v: string) => /^[A-Z0-9.]+$/.test(v) && /\d/.test(v);

/** New key of a stored key (current key function + master for FT / FL / FLAT); null = no change. */
export function rekey(value: string, master: SectionMasterIndex): string | null {
  if (!looksLikeKey(value)) return null;
  const k = sectionKeyWithMaster(value, master, { storedKey: true });
  return k && k !== value ? k : null;
}

export function planRekey(values: StoredKey[], master: SectionMasterIndex): { changes: KeyChange[]; cannotMap: CannotMap[] } {
  const changes: KeyChange[] = [];
  const cannotMap: CannotMap[] = [];
  for (const v of values) {
    const nk = rekey(v.value, master);
    if (nk) changes.push({ ...v, newKey: nk });
    // Sizes only: a value without a digit is a family / category on purpose (generic Tally items).
    if (!/\d/.test(v.value)) continue;
    const key = nk ?? (looksLikeKey(v.value) ? v.value : sectionKey(v.value));
    if (!key) cannotMap.push({ ...v, key: null, why: 'Section not understood – no key' });
    else if (!master.has(key)) cannotMap.push({ ...v, key, why: 'Key not in the section master' });
  }
  return { changes, cannotMap };
}

/**
 * kg/m of a stored key through the current key function + master: the key as stored, else re-keyed (old spelling,
 * FT / FL by the master), else the label; master rows under an old spelling also answer under their current key.
 */
export function currentKeyKgm(master: { sectionKey: string; sectionType: string | null; kgPerM: number }[]): (stored: string | null | undefined, label?: string | null) => number | null {
  const byKey = new Map<string, number>();
  for (const r of master) byKey.set(r.sectionKey, r.kgPerM);
  for (const r of master) {
    const k = sectionKey(r.sectionKey);
    if (k && !byKey.has(k)) byKey.set(k, r.kgPerM);
  }
  const idx = sectionMasterIndex(master);
  return (stored, label) => {
    for (const k of [stored, stored ? sectionKeyWithMaster(stored, idx, { storedKey: true }) : null, label ? sectionKeyWithMaster(label, idx) : null]) if (k && byKey.has(k)) return byKey.get(k)!;
    return null;
  };
}

export interface MasterRow {
  id: number;
  sectionKey: string;
  label: string;
  kgPerM: number;
  kgLocked: boolean;
  stdBasis: string | null;
  approved: boolean;
  sectionType: string | null;
}

export interface MasterMerge {
  key: string;
  keep: MasterRow;
  others: MasterRow[];
}

/**
 * Section master rows under the current key function: one row per new key = rename (when the key changes), several =
 * merge. The row kept is the locked / standard kg/m row (kg locked, then a standard basis, then the one already on the
 * new key, then approved, then the oldest).
 */
export function planMaster(rows: MasterRow[]): { renames: { row: MasterRow; newKey: string }[]; merges: MasterMerge[] } {
  const groups = new Map<string, MasterRow[]>();
  for (const r of rows) {
    const k = (looksLikeKey(r.sectionKey) ? sectionKey(r.sectionKey) : null) ?? r.sectionKey;
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  const renames: { row: MasterRow; newKey: string }[] = [];
  const merges: MasterMerge[] = [];
  const score = (r: MasterRow, key: string) => [r.kgLocked ? 1 : 0, r.stdBasis ? 1 : 0, r.sectionKey === key ? 1 : 0, r.approved ? 1 : 0, -r.id];
  for (const [key, rs] of groups) {
    if (rs.length === 1) {
      if (rs[0].sectionKey !== key) renames.push({ row: rs[0], newKey: key });
      continue;
    }
    const sorted = [...rs].sort((a, b) => {
      const x = score(a, key);
      const y = score(b, key);
      for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return y[i] - x[i];
      return 0;
    });
    merges.push({ key, keep: sorted[0], others: sorted.slice(1) });
  }
  return { renames, merges };
}
