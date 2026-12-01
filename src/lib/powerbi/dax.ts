// Pure DAX / result helpers for the S11 Power BI extract (no network). tests/powerbi.test.ts

export interface ColumnStat {
  table: string;
  column: string;
  min: unknown;
  max: unknown;
  cardinality: number;
  maxLength: number | null;
}

export interface DiscoveredTable {
  name: string;
  rowCount: number;
  columns: ColumnStat[];
}

export type ColType = 'date' | 'number' | 'text' | 'unknown';

/** "'Sales'[Party Name]" / "Sales[Party Name]" / "[Rows]" -> "Party Name" (]] unescaped). */
export function stripColumnName(k: string): string {
  const m = k.match(/^(?:'(?:[^']|'')*'|[^[]*)\[((?:[^\]]|\]\])*)\]$/);
  return m ? m[1].replace(/\]\]/g, ']') : k;
}

/** Rows from executeQueries with the Table[Column] prefixes stripped. */
export function stripRows(rows: Record<string, unknown>[]): Record<string, unknown>[] {
  return rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [stripColumnName(k), v])));
}

export const qTable = (t: string) => `'${t.replace(/'/g, "''")}'`;
export const qCol = (t: string, c: string) => `${qTable(t)}[${c.replace(/\]/g, ']]')}]`;
export const daxString = (s: string) => `"${s.replace(/"/g, '""')}"`;

const ISO_DT = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?)?(Z|[+-]\d{2}:?\d{2})?$/;

export function colType(s: Pick<ColumnStat, 'min' | 'max'>): ColType {
  const v = s.min ?? s.max;
  if (v === null || v === undefined) return 'unknown';
  if (typeof v === 'number') return 'number';
  if (typeof v === 'string' && ISO_DT.test(v)) return 'date';
  if (typeof v === 'string') return 'text';
  return 'unknown';
}

/** Naive datetime from Power BI ("2024-04-01T00:00:00") to ms, read as UTC (no zone shift). */
export const dateMs = (v: unknown) => Date.parse(/Z|[+-]\d{2}:?\d{2}$/.test(String(v)) ? String(v) : `${String(v)}${String(v).length === 10 ? 'T00:00:00' : ''}Z`);

export function daxDate(ms: number): string {
  const d = new Date(ms);
  return `(DATE(${d.getUTCFullYear()}, ${d.getUTCMonth() + 1}, ${d.getUTCDate()}) + TIME(${d.getUTCHours()}, ${d.getUTCMinutes()}, ${d.getUTCSeconds()}))`;
}

export const daxNumber = (n: number) => (Number.isInteger(n) ? String(n) : n.toPrecision(17).replace(/\.?0+$/, ''));

export interface Limits {
  maxRows: number;
  maxValues: number;
  safety: number;
}

/** Rows per query that stay under 100,000 rows and 1,000,000 values (cells), with a safety margin. */
export function rowsPerQuery(columns: number, l: Limits): number {
  return Math.max(1, Math.floor(Math.min(l.maxRows, Math.floor(l.maxValues / Math.max(1, columns))) * l.safety));
}

export interface PagingChoice {
  column: string;
  kind: 'date' | 'number' | 'text';
  cardinality: number;
}

/**
 * Paging column from COLUMNSTATISTICS: a date column first, else a numeric, else a text key – the one with
 * the highest cardinality, and only when one value holds well under a page of rows on average.
 */
export function choosePagingColumn(cols: ColumnStat[], rowCount: number, perPage: number): PagingChoice | null {
  const ok = cols
    .filter((c) => !isHiddenColumn(c.column) && c.cardinality > 1 && rowCount / c.cardinality <= perPage / 2)
    .map((c) => ({ c, t: colType(c) }))
    .filter((x) => x.t !== 'unknown');
  for (const kind of ['date', 'number', 'text'] as const) {
    const best = ok.filter((x) => x.t === kind).sort((a, b) => b.c.cardinality - a.c.cardinality)[0];
    if (best) return { column: best.c.column, kind, cardinality: best.c.cardinality };
  }
  return null;
}

/** Engine helper columns (RowNumber-<guid>) are not data. */
export const isHiddenColumn = (c: string) => /^RowNumber-/i.test(c);

/** Auto date/time tables and other skipped prefixes. */
export const isSkippedTable = (t: string, prefixes: string[]) => prefixes.some((p) => t.startsWith(p));

/** COLUMNSTATISTICS() rows (prefix-stripped) -> tables with their columns, skipped tables / helper columns out. */
export function parseColumnStatistics(rows: Record<string, unknown>[], skipPrefixes: string[]): Map<string, ColumnStat[]> {
  const out = new Map<string, ColumnStat[]>();
  for (const r of stripRows(rows)) {
    const table = String(r['Table Name'] ?? '');
    const column = String(r['Column Name'] ?? '');
    if (!table || !column || isSkippedTable(table, skipPrefixes) || isHiddenColumn(column)) continue;
    const card = Number(r['Cardinality'] ?? 0);
    const ml = r['Max Length'];
    out.set(table, [...(out.get(table) ?? []), { table, column, min: r['Min'] ?? null, max: r['Max'] ?? null, cardinality: Number.isFinite(card) ? card : 0, maxLength: ml === null || ml === undefined ? null : Number(ml) }]);
  }
  return out;
}

/** Google Sheet tab name: max 100 chars, no []*?/\: characters, never "README". */
export function sheetTabName(table: string): string {
  const t = table.replace(/[[\]*?/\\:]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100) || 'Table';
  return t.toUpperCase() === 'README' ? `${t} (table)` : t;
}
