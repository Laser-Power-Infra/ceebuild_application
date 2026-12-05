// Sort / filter / view on every list (Puja 05-12-2026: "every segment to have sort view filters as and where
// applicable"). Pure helpers used by the DOM enhancer src/components/hub/TableSort.tsx (tested in tests/tableTools.test.ts).

/** A number in a cell ("₹ 1,23,456", "12.5 MT", "8 %", "-3"), else null. */
export function cellNum(s: string): number | null {
  const t = s.replace(/[₹,\s%]|Rs\.?|kg\/m|kg|MT|mm|pcs|nos?\.?/gi, '');
  return /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : null;
}

const MON: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };

/** A date in a cell (2026-12-05, 05-12-2026, 5/12/2026, 05 Dec 2026, 5-Dec) as UTC ms, else null. */
export function cellDate(s: string, year = new Date().getFullYear()): number | null {
  const t = s.trim();
  let m = t.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return Date.UTC(+m[1], +m[2] - 1, +m[3]);
  m = t.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/);
  if (m && +m[2] >= 1 && +m[2] <= 12) return Date.UTC(+m[3], +m[2] - 1, +m[1]);
  m = t.match(/^(\d{1,2})[ -]([A-Za-z]{3})[a-z]*[ -,]*(\d{4})?/);
  if (m && MON[m[2].toLowerCase()]) return Date.UTC(m[3] ? +m[3] : year, MON[m[2].toLowerCase()] - 1, +m[1]);
  return null;
}

/** Sort order of two cell texts: numbers as numbers, dates as dates, else text (natural); blanks last. */
export function compareCells(x: string, y: string): number {
  const a = x.trim();
  const b = y.trim();
  const blank = (v: string) => v === '' || v === '–' || v === '-';
  if (blank(a) || blank(b)) return blank(a) === blank(b) ? 0 : blank(a) ? 1 : -1;
  const na = cellNum(a) ?? cellDate(a);
  const nb = cellNum(b) ?? cellDate(b);
  if (na !== null && nb !== null) return na - nb;
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
}

export type ColumnKind = 'date' | 'number' | 'choice' | 'text';

/** Most (60 %+) non-blank cells are dates / numbers; a few repeating values = a choice (filter drop-down). */
export function columnKind(values: string[], maxChoices = 15): ColumnKind {
  const v = values.map((x) => x.trim()).filter((x) => x && x !== '–' && x !== '-');
  if (v.length < 2) return 'text';
  if (v.filter((x) => cellDate(x) !== null).length / v.length >= 0.6) return 'date';
  if (v.filter((x) => cellNum(x) !== null).length / v.length >= 0.6) return 'number';
  const distinct = new Set(v.map((x) => x.toLowerCase())).size;
  if (distinct >= 2 && distinct <= maxChoices && distinct < v.length && v.every((x) => x.length <= 40)) return 'choice';
  return 'text';
}

/** Distinct values of a choice column, sorted, blanks shown as "(blank)". */
export function choiceValues(values: string[]): string[] {
  return [...new Set(values.map((x) => x.trim() || '(blank)'))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
}

/** A row passes when every set filter matches its cell (exact value; "(blank)" = empty cell). */
export function rowPasses(cells: string[], filters: Record<number, string>): boolean {
  return Object.entries(filters).every(([i, want]) => !want || (cells[+i]?.trim() || '(blank)') === want);
}

/** Inside a date range (ms, inclusive); no date with a range set = hidden. */
export function inRange(d: number | null, from: number | null, to: number | null): boolean {
  if (from === null && to === null) return true;
  return d !== null && (from === null || d >= from) && (to === null || d <= to);
}

/** Storage key of a table's hidden columns: page path + its header labels (same table = same key). */
export function viewKey(path: string, heads: string[]): string {
  return `cb-cols:${path}:${heads.map((h) => h.trim().toLowerCase()).join('|')}`.slice(0, 300);
}
