/**
 * Alert tables (display only, 07-12-2026): a red / amber alert that lists items / marks / drawings shows them
 * as a small table (sortable, totals row, copy as TSV, Excel) instead of one run-on sentence. Pure helpers
 * for src/components/ui/AlertTable.tsx – no React, no DB.
 */

export type AlertCell = string | number | null | undefined;
export type AlertRow = Record<string, unknown>;

export interface AlertColumnBase<R extends AlertRow = AlertRow> {
  key: string;
  header: string;
  /** Plain value used for sorting, copy and Excel (default: row[key]). */
  value?: (row: R) => AlertCell;
  /** Sortable by clicking the header (default false). */
  sortable?: boolean;
  /** Summed into the total row. */
  total?: boolean;
  align?: 'left' | 'right';
  /** Left out of copy / Excel (e.g. an action link column). */
  noExport?: boolean;
}

export type SortDir = 'asc' | 'desc';

export const cellValue = <R extends AlertRow>(c: AlertColumnBase<R>, row: R): AlertCell => (c.value ? c.value(row) : (row[c.key] as AlertCell));

/** Numeric-aware compare: numbers by value, text by localeCompare(numeric), blanks last. */
export function compareCells(a: AlertCell, b: AlertCell): number {
  const ea = a === null || a === undefined || a === '';
  const eb = b === null || b === undefined || b === '';
  if (ea || eb) return ea === eb ? 0 : ea ? 1 : -1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
}

/** Rows sorted by one column (stable; blanks stay last in both directions). */
export function sortAlertRows<R extends AlertRow>(rows: R[], col: AlertColumnBase<R> | undefined, dir: SortDir): R[] {
  if (!col) return [...rows];
  const sign = dir === 'desc' ? -1 : 1;
  return rows
    .map((r, i) => ({ r, i, v: cellValue(col, r) }))
    .sort((x, y) => {
      const ex = x.v === null || x.v === undefined || x.v === '';
      const ey = y.v === null || y.v === undefined || y.v === '';
      if (ex || ey) return ex === ey ? x.i - y.i : ex ? 1 : -1;
      return sign * compareCells(x.v, y.v) || x.i - y.i;
    })
    .map((x) => x.r);
}

/** Sum per `total` column (non-numbers ignored); null when no column is totalled. */
export function alertTotals<R extends AlertRow>(columns: AlertColumnBase<R>[], rows: R[]): Record<string, number> | null {
  const cols = columns.filter((c) => c.total);
  if (!cols.length) return null;
  const out: Record<string, number> = {};
  for (const c of cols) {
    let s = 0;
    for (const r of rows) {
      const v = cellValue(c, r);
      const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : 0;
      s += n;
    }
    out[c.key] = Math.round(s * 1000) / 1000;
  }
  return out;
}

/** Header + rows (+ total row) as a matrix for copy / Excel; `#` serial column first when `serial`. */
export function alertMatrix<R extends AlertRow>(columns: AlertColumnBase<R>[], rows: R[], opts: { serial?: boolean; totalLabel?: string } = {}): (string | number)[][] {
  const cols = columns.filter((c) => !c.noExport);
  const head = [...(opts.serial ? ['#'] : []), ...cols.map((c) => c.header)];
  const body = rows.map((r, i) => [...(opts.serial ? [i + 1] : []), ...cols.map((c) => {
    const v = cellValue(c, r);
    return v === null || v === undefined ? '' : v;
  })]);
  const totals = alertTotals(cols, rows);
  if (!totals) return [head, ...body];
  const label = opts.totalLabel ?? 'Total';
  const totalRow: (string | number)[] = [...(opts.serial ? [''] : []), ...cols.map((c) => (c.total ? totals[c.key] : ''))];
  // Label goes in the first non-total data cell, else in the serial cell.
  const first = opts.serial ? 1 : 0;
  const at = totalRow.findIndex((v, i) => i >= first && v === '');
  if (at >= 0) totalRow[at] = label;
  else if (opts.serial) totalRow[0] = label;
  return [head, ...body, totalRow];
}

/** Tab-separated text (tabs / newlines inside a cell become spaces), lines joined with \n. */
export function toTsv(matrix: (string | number)[][]): string {
  return matrix.map((row) => row.map((v) => String(v).replace(/[\t\r\n]+/g, ' ')).join('\t')).join('\n');
}

/** "4P-5 (MARK): reason" -> { item, reason } split at the first ': ' (display only). */
export function splitItemReason(s: string): { item: string; reason: string } {
  const i = s.indexOf(': ');
  return i < 0 ? { item: s, reason: '' } : { item: s.slice(0, i), reason: s.slice(i + 2) };
}
