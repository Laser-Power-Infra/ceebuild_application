// Generic as-is legacy loader core (Puja 30-11 steps 2–3). Pure: no DB, no file I/O.
// A source tab becomes { header, rows: [{ row, values }] } with every cell as text, exactly as shown in
// the sheet. Nothing is cleaned, merged or dropped except completely blank rows (counted).

import { createHash } from 'node:crypto';

export interface SheetData {
  header: string[];
  /** 1-based sheet row number of the header. */
  headerRow: number;
  rows: { row: number; values: string[] }[];
  /** Completely blank rows below the header (not loaded, counted in the report). */
  blankRows: number;
}

/** Cell to text as stored: null / undefined -> "", everything else String(). No trimming of content. */
export const cellText = (v: unknown) => (v === null || v === undefined ? '' : String(v));

export const isBlankRow = (values: unknown[]) => values.every((v) => cellText(v).trim() === '');

/**
 * Split a sheet's cell grid (array of rows, as XLSX sheet_to_json header:1 gives it) into header + data
 * rows. `firstRow` is the 1-based sheet row of grid[0] (from the sheet range).
 */
export function gridToSheet(grid: unknown[][], firstRow = 1, headerRow = 1): SheetData {
  const hIdx = headerRow - firstRow;
  const header = (grid[hIdx] ?? []).map(cellText);
  const rows: SheetData['rows'] = [];
  let blankRows = 0;
  for (let i = hIdx + 1; i < grid.length; i++) {
    const values = (grid[i] ?? []).map(cellText);
    if (isBlankRow(values)) {
      blankRows++;
      continue;
    }
    rows.push({ row: firstRow + i, values });
  }
  // Trailing blank rows inside the sheet range count too; rows after the last value are not "in the file".
  let trailing = 0;
  for (let i = grid.length - 1; i > hIdx && isBlankRow((grid[i] ?? []).map(cellText)); i--) trailing++;
  return { header, headerRow, rows, blankRows: blankRows - trailing };
}

/** JSON snapshot {header, rows:[{row, values}]} (S4 planning register) to SheetData. */
export function jsonToSheet(j: { header: unknown[]; rows: { row: number; values: unknown[] }[] }, headerRow = 1): SheetData {
  const rows: SheetData['rows'] = [];
  let blankRows = 0;
  for (const r of j.rows) {
    const values = r.values.map(cellText);
    if (isBlankRow(values)) blankRows++;
    else rows.push({ row: r.row, values });
  }
  return { header: j.header.map(cellText), headerRow, rows, blankRows };
}

/**
 * Column names for the per-source view: the header text, "col_<n>" for a blank header, " (2)", " (3)" for
 * a repeated one, cut to Postgres' 63-byte identifier limit. Extra cells beyond the header get col_<n>.
 */
export function viewColumns(header: string[], width = header.length): string[] {
  const used = new Map<string, number>();
  const out: string[] = [];
  const reserved = new Set(['lg_row_id', 'source_file', 'source_tab', 'source_row', 'loaded_on']);
  for (let i = 0; i < Math.max(width, header.length); i++) {
    let base = (header[i] ?? '').replace(/\s+/g, ' ').trim() || `col_${i + 1}`;
    if (reserved.has(base.toLowerCase())) base = `${base} (sheet)`;
    base = truncBytes(base, 56);
    const n = (used.get(base.toLowerCase()) ?? 0) + 1;
    used.set(base.toLowerCase(), n);
    out.push(n === 1 ? base : `${base} (${n})`);
  }
  return out;
}

function truncBytes(s: string, max: number) {
  let out = s;
  while (Buffer.byteLength(out, 'utf8') > max) out = out.slice(0, -1);
  return out;
}

export const rowHash = (values: string[]) => createHash('sha1').update(JSON.stringify(values)).digest('hex');

/** Legacy table name for a tab: prefix + lower-case words, e.g. "8b Item (mark) master" -> lg_derived_8b_item_mark_master. */
export function tableName(prefix: string, tab: string) {
  const slug = tab
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return `${prefix}${slug}`.slice(0, 60);
}

/** Quote a Postgres identifier. */
export const ident = (s: string) => `"${s.replace(/"/g, '""')}"`;

/**
 * CREATE VIEW text for a source: legacy row id, provenance, then every column as text.
 * Excluded rows (lg_row_flags.excluded_reason: formula residue, …) and EXCLUDED sources (Puja's derived
 * workbook) are not in the view: the rows stay in lg_row as-is (read-only), nothing downstream sees them.
 */
export function viewSql(table: string, sourceId: number, columns: string[]) {
  const cols = columns.map((c, i) => `r.vals->>${i} AS ${ident(c)}`).join(',\n  ');
  const id = Number(sourceId);
  return `CREATE OR REPLACE VIEW ${ident(table)} AS SELECT r.id AS lg_row_id, r.source_file, r.source_tab, r.source_row, r.loaded_on,\n  ${cols}\nFROM lg_row r WHERE r.source_id = ${id} AND NOT EXISTS (SELECT 1 FROM lg_row_flags f WHERE f.lg_row_id = r.id AND f.excluded_reason IS NOT NULL) AND EXISTS (SELECT 1 FROM lg_source s WHERE s.id = ${id} AND s.status = 'ACTIVE')`;
}

export interface RowCheck {
  /** Header text of the column checked. */
  column: string;
  /** "blank": loaded, listed as an exception when the cell is blank. */
  when: 'blank';
  reason: string;
}

/** Rows that are loaded but listed as exceptions (with reason) by the manifest checks. */
export function checkRows(sheet: SheetData, checks: RowCheck[]): { reason: string; rows: number[] }[] {
  return checks
    .map((c) => {
      const i = sheet.header.findIndex((h) => h.trim().toUpperCase() === c.column.trim().toUpperCase());
      if (i < 0) return { reason: `${c.reason} (column "${c.column}" not found)`, rows: [] };
      return { reason: c.reason, rows: sheet.rows.filter((r) => cellText(r.values[i]).trim() === '').map((r) => r.row) };
    })
    .filter((e) => e.rows.length > 0 || e.reason.includes('not found'));
}
