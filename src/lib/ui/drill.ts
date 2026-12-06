/**
 * App-wide tile rule (Puja 06-12-2026): every tile / count opens exactly the records behind its number. The list heading
 * repeats the tile name + figure + filter, the list total equals the tile figure, Back returns to the page (filters and
 * scroll kept), and a 0 tile still opens with "why 0" and the data date. Pure and client-safe.
 */

export type DrillAlign = 'left' | 'right';
export type DrillCell = string | number | null;

export interface DrillCol {
  key: string;
  label: string;
  /** Numbers are right-aligned and grouped en-IN. */
  kind?: 'text' | 'num' | 'inr' | 'mt' | 'date';
  /** Rs columns are left out for roles without money.view. */
  money?: boolean;
}

export interface DrillRow {
  /** Record page the row opens (order, voucher, bill …); null = no record page. */
  href: string | null;
  cells: Record<string, DrillCell>;
  /** The figure this row adds to the tile total. */
  value: number;
  tone?: 'red' | 'amber' | null;
}

export interface DrillList {
  /** Tile name as on the tile, e.g. "Outstanding (₹)". */
  tile: string;
  /** Filter in words, e.g. "open orders" / "December 2026". */
  filter: string;
  /** Unit of the tile figure: the total is shown in it. */
  /** count = one record per row (figure = rows); qty = a number summed over the rows (e.g. open items per list). */
  unit: 'inr' | 'mt' | 'count' | 'kg' | 'qty';
  /** Noun of one row, singular / plural, for "15 orders". */
  noun: [string, string];
  cols: DrillCol[];
  rows: DrillRow[];
  /** Date of the data (yyyy-mm-dd), e.g. the Tally "as on" date; shown in the heading and when 0. */
  asOf: string | null;
  /** Why the list can be empty (source and basis), shown when there is no row. */
  whyZero: string;
  /** What the tile counts, its source and basis. */
  basis: string;
  /** Tile figure computed by the tile's own code; when set and not equal to the list total, the page says so (red). */
  tileFigure?: number | null;
  /** Extra lines (e.g. how this figure differs from a near one on another page). */
  notes?: string[];
  /** Source not loaded: shown instead of the list ("–", never a false 0). */
  notLoaded?: string | null;
}

/** ₹ with Indian grouping, no decimals. */
export function inrFull(n: number): string {
  const v = Math.round(n);
  const s = String(Math.abs(v));
  let last = s.slice(-3);
  let rest = s.slice(0, -3);
  if (rest) last = ',' + last;
  rest = rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',');
  return (v < 0 ? '-' : '') + rest + last;
}

/** Figure of a total in the tile's unit, as the heading prints it. */
export function drillFigure(total: number, unit: DrillList['unit']): string {
  if (unit === 'inr') return `₹${inrFull(total)}`;
  if (unit === 'mt') return `${total.toLocaleString('en-IN', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} MT`;
  if (unit === 'kg') return `${Math.round(total).toLocaleString('en-IN')} kg`;
  return Math.round(total).toLocaleString('en-IN');
}

export const listTotal = (rows: Pick<DrillRow, 'value'>[]) => rows.reduce((s, r) => s + (Number.isFinite(r.value) ? r.value : 0), 0);

/** "Outstanding (₹) · ₹5,15,88,724 · 15 orders · open orders" – the heading of a tile's list. */
export function drillHeading(l: Pick<DrillList, 'tile' | 'filter' | 'unit' | 'noun'> & { rows: Pick<DrillRow, 'value'>[] }): string {
  const n = l.rows.length;
  const parts = [l.tile];
  if (l.unit !== 'count') parts.push(drillFigure(listTotal(l.rows), l.unit));
  parts.push(`${n.toLocaleString('en-IN')} ${n === 1 ? l.noun[0] : l.noun[1]}`);
  if (l.filter) parts.push(l.filter);
  return parts.join(' · ');
}

/** Tolerance of the "list total = tile" check: half of the last digit shown. */
const TOL: Record<DrillList['unit'], number> = { inr: 1, mt: 0.05, kg: 1, count: 0, qty: 0 };

/** Does the list add up to the tile figure? (a count tile compares the row count). */
export function totalMatches(l: Pick<DrillList, 'unit' | 'tileFigure'> & { rows: Pick<DrillRow, 'value'>[] }): { ok: boolean; list: number; tile: number | null } {
  const list = l.unit === 'count' ? l.rows.length : listTotal(l.rows);
  if (l.tileFigure == null) return { ok: true, list, tile: null };
  return { ok: Math.abs(list - l.tileFigure) <= TOL[l.unit] + 1e-9, list, tile: l.tileFigure };
}

/** dd-mm-yyyy of a yyyy-mm-dd (or ISO) date. */
export function ddmmyyyy(d: string | null | undefined): string {
  if (!d) return '–';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : d;
}

/** The line shown on an empty list: why the tile is 0 and how old the data is. */
export function whyZeroLine(l: Pick<DrillList, 'whyZero' | 'asOf'>): string {
  return `Why 0: ${l.whyZero}${l.asOf ? ` Data as of ${ddmmyyyy(l.asOf)}.` : ' No data date.'}`;
}

/**
 * Link of a tile to its list. `from` = the page the tile is on (Back goes there when the list was opened directly, e.g.
 * from a bookmark; otherwise Back is the browser's own back and keeps the page's filters and scroll).
 */
export function drillHref(key: string, from: string, params: Record<string, string | number | null | undefined> = {}): string {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== null && v !== undefined && v !== '') u.set(k, String(v));
  u.set('from', from);
  return `/drill/${encodeURIComponent(key)}?${u.toString()}`;
}

/**
 * Heading of a tile that filters the list on its own page ("filter" tiles): "Tile · figure · N rows · filter".
 * `figure` = the tile's own figure when it is not the row count (kg, MT, ₹ …); null = a count tile.
 */
export function filterHeading(tile: string, n: number, opts: { figure?: string | null; noun?: [string, string]; filter?: string | null } = {}): string {
  const noun = opts.noun ?? ['row', 'rows'];
  const parts = [tile];
  if (opts.figure) parts.push(opts.figure);
  parts.push(`${n.toLocaleString('en-IN')} ${n === 1 ? noun[0] : noun[1]}`);
  if (opts.filter) parts.push(opts.filter);
  return parts.join(' · ');
}

/** Link of a "filter" tile: the page with the filter in its query and the list's anchor (Back = browser back). */
export function filterHref(path: string, params: Record<string, string | number | null | undefined>, anchor?: string): string {
  const [base, q0] = path.split('?');
  const u = new URLSearchParams(q0 ?? '');
  for (const [k, v] of Object.entries(params)) {
    if (v === null || v === undefined || v === '') u.delete(k);
    else u.set(k, String(v));
  }
  const q = u.toString();
  return `${base}${q ? `?${q}` : ''}${anchor ? `#${anchor}` : ''}`;
}

/** A `from` value is only followed when it is a page of this app (no open redirect). */
export function safeFrom(from: string | null | undefined, fallback = '/home'): string {
  return from && from.startsWith('/') && !from.startsWith('//') ? from : fallback;
}

/** Cell text in the list (dates dd-mm-yyyy, ₹ / MT grouped en-IN). */
export function cellText(v: DrillCell, kind: DrillCol['kind'] = 'text'): string {
  if (v === null || v === undefined || v === '') return '–';
  if (kind === 'date') return ddmmyyyy(String(v));
  if (typeof v !== 'number') return String(v);
  if (kind === 'inr') return inrFull(v);
  if (kind === 'mt') return v.toLocaleString('en-IN', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
  if (kind === 'num') return v.toLocaleString('en-IN', { maximumFractionDigits: 2 });
  return String(v);
}
