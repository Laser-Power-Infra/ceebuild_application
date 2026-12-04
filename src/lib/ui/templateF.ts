// Common UI of Puja's screen templates (docs/ui-templates/*_rev1.json, `common_ui`, 02-12-2026): pure helpers
// behind src/components/ui/template/* – tile values, colours, table search / filter / sort / export, drawing links.
// Kept framework-free so the rules are unit-tested (tests/uiTemplate.test.ts) and reused by every screen builder.

/** Colours (common_ui.colors): ok green, due/warn amber, overdue/blocked red, info blue; neutral = grey. */
export type Tone = 'ok' | 'due' | 'blocked' | 'info' | 'neutral';

export const TONE_BADGE: Record<Tone, string> = {
  ok: 'bg-cb-ok-soft text-cb-ok',
  due: 'bg-cb-warn-soft text-cb-warn',
  blocked: 'bg-cb-bad-soft text-cb-bad',
  info: 'bg-blue-100 text-blue-800',
  neutral: 'bg-cb-idle-soft text-cb-idle',
};
export const TONE_TILE: Record<Tone, string> = {
  ok: 'border-cb-ok/40 bg-cb-ok-soft',
  due: 'border-cb-warn/40 bg-cb-warn-soft',
  blocked: 'border-cb-bad/40 bg-cb-bad-soft',
  info: 'border-blue-200 bg-blue-50',
  neutral: 'border-cb-line bg-white',
};
export const TONE_ROW: Record<Tone, string> = {
  ok: '',
  due: 'bg-amber-50/60',
  blocked: 'bg-rose-50/70',
  info: '',
  neutral: '',
};

const BLOCKED = /\b(overdue|blocked|expired|not ok|fail(ed)?|reject(ed)?|breakdown|short|missing|life over|ncr open|below min|out of (band|limit)|hold(ing)? - blocked|stopped|lost|scrap(ped)? short)\b/i;
const DUE = /\b(due|pending|waiting|hold|held|partial|near|to be arranged|in progress|open|proposed|requested|draft|awaiting|not done|idle|unverified|verification pending)\b/i;
const OK = /\b(ok|done|pass(ed)?|approved|closed|released|verified|ready|complete(d)?|received|calibrated|valid|sent|running|in use|cleared|sold)\b/i;

/** Colour of a status text: red words first (overdue / blocked / expired / NOT OK …), then amber, then green, else blue. */
export function toneOf(status: string | null | undefined): Tone {
  const s = (status ?? '').replace(/[_-]+/g, ' ').trim();
  if (!s) return 'neutral';
  if (BLOCKED.test(s)) return 'blocked';
  if (DUE.test(s)) return 'due';
  if (OK.test(s)) return 'ok';
  return 'info';
}

/** Tone of a due date against today (both yyyy-mm-dd): past = blocked, within `leadDays` = due, else ok. */
export function dueTone(dueDate: string | null | undefined, today: string, leadDays = 7): Tone {
  if (!dueDate) return 'neutral';
  const d = Date.parse(`${dueDate.slice(0, 10)}T00:00:00Z`);
  const t = Date.parse(`${today.slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(d) || !Number.isFinite(t)) return 'neutral';
  const days = Math.round((d - t) / 86_400_000);
  if (days < 0) return 'blocked';
  if (days <= leadDays) return 'due';
  return 'ok';
}

// ---- units (common_ui.units: kg and MT with 1 decimal for MT; Rs in lakh on tiles, full on tables)
const IN = 'en-IN';
export const fmtKg = (kg: number | null | undefined) => (kg === null || kg === undefined || !Number.isFinite(kg) ? '–' : `${Math.round(kg).toLocaleString(IN)} kg`);
export const fmtMt = (kg: number | null | undefined) =>
  kg === null || kg === undefined || !Number.isFinite(kg) ? '–' : `${(Math.round(kg / 100) / 10).toLocaleString(IN, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} MT`;
/** "12,345 kg · 12.3 MT" (tiles). */
export const fmtKgMt = (kg: number | null | undefined) => (kg === null || kg === undefined || !Number.isFinite(kg) ? '–' : `${fmtKg(kg)} · ${fmtMt(kg)}`);
/** Rs in lakh for tiles: "Rs 1.23 L". */
export const fmtLakh = (rs: number | null | undefined) =>
  rs === null || rs === undefined || !Number.isFinite(rs) ? '–' : `Rs ${(rs / 100000).toLocaleString(IN, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} L`;
/** Rs in full for tables: "Rs 1,23,456". */
export const fmtRs = (rs: number | null | undefined) => (rs === null || rs === undefined || !Number.isFinite(rs) ? '–' : `Rs ${Math.round(rs).toLocaleString(IN)}`);

// ---- tables (common_ui.table: search box, column filters, sort, export Excel, sticky header, row action at row end)
export type Cell = string | number | boolean | null | undefined;
export interface TRow {
  id: string | number;
  /** Plain values per column key: what search, filters, sort, tiles and the Excel export use. */
  values: Record<string, Cell>;
  /** Tile keys this row belongs to (a tile click filters to rows carrying its key). */
  tags?: string[];
  tone?: Tone;
}
export interface TColumn {
  key: string;
  label: string;
  align?: 'left' | 'right' | 'center';
  /** Show a column filter (pick values). Default: true for text columns with 2–40 distinct values. */
  filter?: boolean;
  sort?: boolean;
  /** Left out of the Excel export (e.g. action column). */
  noExport?: boolean;
  /**
   * Money column: hidden (cell, filter, export) for roles without money.view. Hiding is display only – rows are
   * props of a client component, so the CALLER must leave Rs values out of `values` / `cells` for those roles.
   */
  money?: boolean;
}

export const cellText = (v: Cell) => (v === null || v === undefined ? '' : typeof v === 'boolean' ? (v ? 'Yes' : 'No') : String(v));

/** Rows whose values contain every word of `q` (case-insensitive, any column). */
export function searchRows<R extends TRow>(rows: R[], q: string, keys?: string[]): R[] {
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return rows;
  return rows.filter((r) => {
    const t = (keys ?? Object.keys(r.values)).map((k) => cellText(r.values[k])).join(' ').toLowerCase();
    return words.every((w) => t.includes(w));
  });
}

/** Column filters: key → allowed values (empty / missing = no filter). Blank cells match "(blank)". */
export const BLANK = '(blank)';
export function filterRows<R extends TRow>(rows: R[], filters: Record<string, string[]>): R[] {
  const active = Object.entries(filters).filter(([, v]) => v && v.length);
  if (!active.length) return rows;
  return rows.filter((r) => active.every(([k, allowed]) => allowed.includes(cellText(r.values[k]) || BLANK)));
}

/** Distinct values of a column, sorted (numbers numerically), blanks as "(blank)". */
export function distinctValues(rows: TRow[], key: string): string[] {
  const set = new Set(rows.map((r) => cellText(r.values[key]) || BLANK));
  const vals = [...set].filter((v) => v !== BLANK).sort(compareCells);
  return set.has(BLANK) ? [...vals, BLANK] : vals;
}

function compareCells(a: Cell, b: Cell): number {
  const an = typeof a === 'number' ? a : a !== null && a !== undefined && a !== '' && !Number.isNaN(Number(a)) ? Number(a) : null;
  const bn = typeof b === 'number' ? b : b !== null && b !== undefined && b !== '' && !Number.isNaN(Number(b)) ? Number(b) : null;
  if (an !== null && bn !== null) return an - bn;
  const as = cellText(a);
  const bs = cellText(b);
  if (!as && bs) return 1; // blanks last
  if (as && !bs) return -1;
  return as.localeCompare(bs, IN, { numeric: true, sensitivity: 'base' });
}

/** Stable sort by a column; blanks always last. */
export function sortRows<R extends TRow>(rows: R[], key: string | null, dir: 'asc' | 'desc'): R[] {
  if (!key) return rows;
  return rows
    .map((r, i) => ({ r, i }))
    .sort((x, y) => {
      const a = x.r.values[key];
      const b = y.r.values[key];
      const blankA = cellText(a) === '';
      const blankB = cellText(b) === '';
      if (blankA !== blankB) return blankA ? 1 : -1;
      const c = compareCells(a, b);
      return (dir === 'asc' ? c : -c) || x.i - y.i;
    })
    .map((x) => x.r);
}

/** Should a column show a value filter by default: text values with 2..40 distinct entries. */
export function autoFilter(rows: TRow[], key: string): boolean {
  const vals = distinctValues(rows, key);
  if (vals.length < 2 || vals.length > 40) return false;
  return rows.some((r) => typeof r.values[key] === 'string');
}

export interface TileDef {
  key: string;
  label: string;
  kg?: number | null;
  rs?: number | null;
  count?: number | null;
  /** Unit word after the count ("rows", "cards", "lots" …). */
  countLabel?: string;
  sub?: string;
  tone?: Tone;
}

/** Totals of the rows tagged with `tag` (or all rows when tag is null): count, kg, Rs. */
export function tileTotals(rows: TRow[], tag: string | null, kgKey?: string, rsKey?: string) {
  const list = tag === null ? rows : rows.filter((r) => r.tags?.includes(tag));
  const sum = (k?: string) => (k ? list.reduce((s, r) => s + (typeof r.values[k] === 'number' ? (r.values[k] as number) : Number(r.values[k]) || 0), 0) : null);
  return { count: list.length, kg: sum(kgKey), rs: sum(rsKey) };
}

/** Fill missing kg / Rs / count of tiles from the tagged rows. */
export function withTotals(tiles: TileDef[], rows: TRow[], kgKey?: string, rsKey?: string): TileDef[] {
  return tiles.map((t) => {
    const x = tileTotals(rows, t.key, kgKey, rsKey);
    return { ...t, count: t.count ?? x.count, kg: t.kg !== undefined ? t.kg : kgKey ? x.kg : undefined, rs: t.rs !== undefined ? t.rs : rsKey ? x.rs : undefined };
  });
}

/** Header + data rows for the Excel export of the visible columns (money columns only when allowed). */
export function exportMatrix(columns: TColumn[], rows: TRow[], money: boolean): Cell[][] {
  const cols = columns.filter((c) => !c.noExport && (money || !c.money));
  return [cols.map((c) => c.label), ...rows.map((r) => cols.map((c) => (typeof r.values[c.key] === 'boolean' ? cellText(r.values[c.key]) : (r.values[c.key] ?? ''))))];
}

/** Safe Excel file name: "<base>-yyyy-mm-dd.xlsx". */
export function exportFileName(base: string, date = new Date()): string {
  const clean = base.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-') || 'export';
  return `${clean}-${date.toISOString().slice(0, 10)}.xlsx`;
}

// ---- drawing links (common_ui.every_page: drawing links where a part / mark is shown)
/** In-app part drawing of a mark of an order (generated drawing viewer, never a download link). */
export function drawingHref(orderId: number | null | undefined, mark: string | null | undefined): string | null {
  if (!orderId || !mark || !String(mark).trim()) return null;
  return `/api/generated-drawings/part?orderId=${orderId}&mark=${encodeURIComponent(String(mark).trim())}`;
}

// ---- Report issue → the Ask Ceebuild panel's Report tab (existing feedback form)
export const REPORT_EVENT = 'ceebuild:report-issue';
