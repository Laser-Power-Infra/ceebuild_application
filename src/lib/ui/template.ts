/**
 * Puja's UI templates rev 1 (02-12-2026, docs/ui-templates/*.json) – `common_ui` as pure helpers, used by
 * the shared components in src/components/ui/template/* (TemplateTiles, TemplateTable, PageHelp,
 * TemplateContextMenu) and their tests. No React, no DB.
 *
 *  - units: kg and MT with 1 decimal for MT; Rs in lakh on tiles, full on tables
 *  - tile: label, kg/MT, Rs value (where money), count; click filters the list below; breadcrumb; Back resets
 *  - table: search box, column filters, sort, export Excel, sticky header, row action at the end
 *  - colours: ok green, due/warn amber, overdue/blocked red, info blue
 */

export type TemplateTone = 'green' | 'amber' | 'red' | 'blue' | 'grey';

/** Template colour rule: ok = green, due / warn = amber, overdue / blocked = red, info = blue. */
export function toneFor(state: 'ok' | 'due' | 'warn' | 'overdue' | 'blocked' | 'info' | null | undefined): TemplateTone {
  switch (state) {
    case 'ok':
      return 'green';
    case 'due':
    case 'warn':
      return 'amber';
    case 'overdue':
    case 'blocked':
      return 'red';
    case 'info':
      return 'blue';
    default:
      return 'grey';
  }
}

/** Tone of a due date against today (yyyy-mm-dd): past = red, within `warnDays` = amber, else green; none = grey. */
export function dueTone(due: string | null | undefined, today: string, warnDays = 3): TemplateTone {
  if (!due || !/^\d{4}-\d{2}-\d{2}/.test(due)) return 'grey';
  const d = Math.round((Date.parse(`${due.slice(0, 10)}T00:00:00Z`) - Date.parse(`${today.slice(0, 10)}T00:00:00Z`)) / 86_400_000);
  if (d < 0) return 'red';
  if (d <= warnDays) return 'amber';
  return 'green';
}

/** Rs in lakh for tiles: "Rs 12.35 lakh"; null = "–". */
export function fmtLakh(rs: number | null | undefined): string {
  if (rs === null || rs === undefined || !Number.isFinite(rs)) return '–';
  const l = rs / 100_000;
  return `Rs ${l.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} lakh`;
}

/** Full Rs for tables: "Rs 12,34,567". */
export function fmtRsFull(rs: number | null | undefined): string {
  if (rs === null || rs === undefined || !Number.isFinite(rs)) return '–';
  return `Rs ${Math.round(rs).toLocaleString('en-IN')}`;
}

/** MT with 1 decimal from kg: 12345 -> "12.3 MT". */
export function fmtMt(kg: number | null | undefined): string {
  if (kg === null || kg === undefined || !Number.isFinite(kg)) return '–';
  return `${(kg / 1000).toLocaleString('en-IN', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} MT`;
}

/** kg below 1 MT, else MT (1 decimal): 850 -> "850 kg", 12345 -> "12.3 MT". */
export function fmtKgMt(kg: number | null | undefined): string {
  if (kg === null || kg === undefined || !Number.isFinite(kg)) return '–';
  if (Math.abs(kg) < 1000) return `${Math.round(kg).toLocaleString('en-IN')} kg`;
  return fmtMt(kg);
}

// ------------------------------------------------------------------ tiles

export interface TileDef {
  key: string;
  label: string;
  /** Free value shown first (e.g. "62.5 %", a date) when the tile is not a count. */
  value?: string | null;
  count?: number | null;
  kg?: number | null;
  rs?: number | null;
  tone?: TemplateTone;
  sub?: string | null;
  href?: string | null;
}

/** The value lines a tile shows (value, count, kg/MT, Rs in lakh – Rs only for money roles). */
export function tileLines(t: TileDef, money: boolean): string[] {
  const out: string[] = [];
  if (t.value) out.push(t.value);
  if (t.count !== undefined && t.count !== null) out.push(String(t.count));
  if (t.kg !== undefined && t.kg !== null) out.push(fmtKgMt(t.kg));
  if (money && t.rs !== undefined && t.rs !== null) out.push(fmtLakh(t.rs));
  return out;
}

/** Breadcrumb for a page with a tile filter: [page, tile label] or [page]. */
export function breadcrumb(page: string, tiles: { key: string; label: string }[], active: string | null | undefined): string[] {
  const t = active ? tiles.find((x) => x.key === active) : null;
  return t ? [page, t.label] : [page];
}

// ------------------------------------------------------------------ tables

export type CellValue = string | number | null | undefined;

export interface TableColumnDef {
  key: string;
  label: string;
  align?: 'left' | 'right';
  /** 'select' = dropdown of the distinct values; 'text' = contains; false = no filter. Default 'text'. */
  filter?: 'select' | 'text' | false;
  /** false = no sort on this column. */
  sort?: boolean;
}

export interface TableRowData {
  key: string;
  /** Plain values per column key – used for search, filters, sort and the Excel export. */
  values: Record<string, CellValue>;
}

const norm = (v: CellValue) => (v === null || v === undefined ? '' : String(v)).toLowerCase();

/** Rows matching every word of `q` in any column value. */
export function searchRows<R extends TableRowData>(rows: R[], q: string): R[] {
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return rows;
  return rows.filter((r) => {
    const text = Object.values(r.values).map(norm).join(' ');
    return words.every((w) => text.includes(w));
  });
}

/** Column filters: 'select' columns match exactly, others contain the text (case-insensitive). */
export function filterByColumns<R extends TableRowData>(rows: R[], filters: Record<string, string>, columns: TableColumnDef[]): R[] {
  const active = Object.entries(filters).filter(([, v]) => v !== '');
  if (!active.length) return rows;
  const kind = new Map(columns.map((c) => [c.key, c.filter ?? 'text']));
  return rows.filter((r) =>
    active.every(([k, v]) => {
      const cell = norm(r.values[k]);
      return kind.get(k) === 'select' ? cell === v.toLowerCase() : cell.includes(v.toLowerCase());
    }),
  );
}

/** Sort by a column: numbers numerically, dates / text naturally; blanks always last. */
export function sortRows<R extends TableRowData>(rows: R[], key: string | null, dir: 'asc' | 'desc'): R[] {
  if (!key) return rows;
  const sign = dir === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    const x = a.values[key];
    const y = b.values[key];
    const xe = x === null || x === undefined || x === '';
    const ye = y === null || y === undefined || y === '';
    if (xe || ye) return xe === ye ? 0 : xe ? 1 : -1;
    if (typeof x === 'number' && typeof y === 'number') return (x - y) * sign;
    return String(x).localeCompare(String(y), 'en-IN', { numeric: true, sensitivity: 'base' }) * sign;
  });
}

/** Distinct non-empty values of a column (for a 'select' filter), sorted. */
export function distinctValues(rows: TableRowData[], key: string): string[] {
  const s = new Set<string>();
  for (const r of rows) {
    const v = r.values[key];
    if (v !== null && v !== undefined && v !== '') s.add(String(v));
  }
  return [...s].sort((a, b) => a.localeCompare(b, 'en-IN', { numeric: true }));
}

/** Search + column filters + sort in one go (what the table shows). */
export function viewRows<R extends TableRowData>(rows: R[], o: { q: string; filters: Record<string, string>; sortKey: string | null; sortDir: 'asc' | 'desc'; columns: TableColumnDef[] }): R[] {
  return sortRows(filterByColumns(searchRows(rows, o.q), o.filters, o.columns), o.sortKey, o.sortDir);
}

/** Array-of-arrays for the Excel export: header row + one row per table row (values only). */
export function exportMatrix(columns: TableColumnDef[], rows: TableRowData[]): (string | number)[][] {
  return [columns.map((c) => c.label), ...rows.map((r) => columns.map((c) => (r.values[c.key] === null || r.values[c.key] === undefined ? '' : (r.values[c.key] as string | number))))];
}

/** Safe Excel file name: "<base>_<yyyy-mm-dd>.xlsx". */
export function exportFileName(base: string, today: string): string {
  const b = base.replace(/[^\w.-]+/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '') || 'export';
  return `${b}_${today.slice(0, 10)}.xlsx`;
}

// ------------------------------------------------------------------ right-click menu

/** The template's right-click menu items, in order. */
export const CONTEXT_MENU_ITEMS = ['Read aloud', 'Ask about this', 'Explain this figure', 'Copy with source'] as const;

/** Question sent to Ask Ceebuild by "Explain this figure". */
export function explainPrompt(text: string): string {
  return `Explain this figure – how it is worked out and where it comes from: ${text.trim()}`;
}

/** Clipboard text for "Copy with source": the text plus page title, link and time. */
export function copyWithSource(text: string, src: { title: string; url: string; at: Date }): string {
  const when = src.at.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });
  return `${text.trim()}\n\nSource: ${src.title.replace(/ · Ceebuild$/, '')} – ${src.url} (as on ${when}, Ceebuild Company (P) Ltd.)`;
}
