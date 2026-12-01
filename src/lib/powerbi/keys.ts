// S11 append-only keys: proposal from COLUMNSTATISTICS and the append plan (pure). tests/powerbi.test.ts
//
// A key is a column or column combination whose distinct count equals the row count. Until Puja confirms a
// key (scripts/legacy/powerbi_keys.json), a table is "TBD": each row is matched on its whole content
// (identical rows are never loaded twice, a changed row loads as a new row).
// With a key: a new key -> new row (version 1); same key, same content -> nothing; same key, changed
// content -> a NEW version row (the old legacy row stays as it was – lg_row is read-only).

import { rowHash } from '../legacy/loadCore';
import { isHiddenColumn, type DiscoveredTable } from './dax';
import type { KeySpec } from './config';

export interface KeyProposal {
  table: string;
  rowCount: number;
  key: string[] | null;
  basis: string;
  alternatives: string[][];
}

const looksLikeId = (c: string) => /(^|[\s_])(id|no|code|key|number|sl|slno|voucher|bill|invoice)([\s_.]|$)/i.test(c);

/** Single columns with cardinality == row count, and the column pairs / triples worth checking. */
export function keyCandidates(t: DiscoveredTable): { single: string[]; combos: string[][] } {
  const cols = t.columns.filter((c) => !isHiddenColumn(c.column) && c.cardinality > 1);
  const single = cols
    .filter((c) => t.rowCount > 0 && c.cardinality === t.rowCount)
    .sort((a, b) => Number(looksLikeId(b.column)) - Number(looksLikeId(a.column)) || (a.maxLength ?? 99) - (b.maxLength ?? 99))
    .map((c) => c.column);
  const top = [...cols].sort((a, b) => b.cardinality - a.cardinality || Number(looksLikeId(b.column)) - Number(looksLikeId(a.column))).slice(0, 8);
  const combos: string[][] = [];
  for (let i = 0; i < top.length; i++)
    for (let j = i + 1; j < top.length; j++) if (top[i].cardinality * top[j].cardinality >= t.rowCount) combos.push([top[i].column, top[j].column]);
  const t5 = top.slice(0, 5);
  for (let i = 0; i < t5.length; i++)
    for (let j = i + 1; j < t5.length; j++)
      for (let k = j + 1; k < t5.length; k++) if (t5[i].cardinality * t5[j].cardinality * t5[k].cardinality >= t.rowCount) combos.push([t5[i].column, t5[j].column, t5[k].column]);
  return { single, combos };
}

/**
 * Proposed key: a unique single column (id-like names first), else the first column combo whose distinct
 * count (checked with `distinct`, a DAX COUNTROWS(SUMMARIZE(...)) query) equals the row count.
 */
export async function proposeKey(t: DiscoveredTable, distinct?: (cols: string[]) => Promise<number>, maxChecks = 15): Promise<KeyProposal> {
  const { single, combos } = keyCandidates(t);
  if (!t.rowCount) return { table: t.name, rowCount: 0, key: null, basis: 'table is empty – decide after data exists', alternatives: [] };
  if (single.length) return { table: t.name, rowCount: t.rowCount, key: [single[0]], basis: `"${single[0]}" has ${t.rowCount} distinct values = row count`, alternatives: single.slice(1, 5).map((c) => [c]) };
  if (!distinct) return { table: t.name, rowCount: t.rowCount, key: null, basis: 'no single unique column – run discovery to check column combinations', alternatives: combos.slice(0, 5) };
  const found: string[][] = [];
  for (const c of combos.slice(0, maxChecks)) {
    if ((await distinct(c)) === t.rowCount) found.push(c);
    if (found.length >= 3) break;
  }
  if (found.length) return { table: t.name, rowCount: t.rowCount, key: found[0], basis: `${found[0].join(' + ')} has ${t.rowCount} distinct combinations = row count`, alternatives: found.slice(1) };
  return { table: t.name, rowCount: t.rowCount, key: null, basis: `no unique column or combination found (checked ${Math.min(maxChecks, combos.length)}) – stays TBD (whole-row match)`, alternatives: [] };
}

export interface ExistingVersion {
  version: number;
  hash: string;
}

export interface PlannedInsert {
  values: string[];
  hash: string;
  key: string;
  version: number;
  kind: 'NEW' | 'VERSION';
}

export interface AppendPlan {
  keyMode: 'KEY' | 'TBD';
  inserts: PlannedInsert[];
  unchanged: number;
  newRows: number;
  newVersions: number;
  /** Same key more than once in this extract (kept apart as key#2, key#3 …). */
  duplicateKeys: number;
  /** Key columns missing from the header (the table falls back to TBD). */
  missingKeyColumns: string[];
  /** Keys already loaded but not in this extract (kept; nothing is deleted). */
  notInExtract: number;
}

/**
 * What to append for one extract. `existing` = latest version per key already loaded for this source.
 */
export function planAppend(header: string[], rows: string[][], spec: KeySpec, existing: Map<string, ExistingVersion>): AppendPlan {
  let keyCols: number[] | null = null;
  let missing: string[] = [];
  if (spec !== 'TBD') {
    const idx = spec.map((c) => header.findIndex((h) => h.trim().toLowerCase() === c.trim().toLowerCase()));
    missing = spec.filter((_, i) => idx[i] < 0);
    if (!missing.length) keyCols = idx;
  }
  const seen = new Map<string, number>();
  const plan: AppendPlan = { keyMode: keyCols ? 'KEY' : 'TBD', inserts: [], unchanged: 0, newRows: 0, newVersions: 0, duplicateKeys: 0, missingKeyColumns: missing, notInExtract: 0 };
  const touched = new Set<string>();
  for (const values of rows) {
    const hash = rowHash(values);
    const base = keyCols ? JSON.stringify(keyCols.map((i) => (values[i] ?? '').trim())) : `row:${hash}`;
    const occ = (seen.get(base) ?? 0) + 1;
    seen.set(base, occ);
    if (occ > 1 && keyCols) plan.duplicateKeys++;
    const key = occ === 1 ? base : `${base}#${occ}`;
    touched.add(key);
    const old = existing.get(key);
    if (!old) {
      plan.inserts.push({ values, hash, key, version: 1, kind: 'NEW' });
      plan.newRows++;
    } else if (old.hash === hash) plan.unchanged++;
    else {
      plan.inserts.push({ values, hash, key, version: old.version + 1, kind: 'VERSION' });
      plan.newVersions++;
    }
  }
  for (const k of existing.keys()) if (!touched.has(k)) plan.notInExtract++;
  return plan;
}
