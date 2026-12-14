/**
 * BOM Register – app → sheet push, pure rules (rule 251, Puja 14-12-2026). Tests: tests/bomRegister.test.ts.
 *
 * Column ownership (header text, never position):
 * - APP-OWNED: written / overwritten by the app on every push (incl. "App last synced").
 * - VALIDATION: App BOM issue, Check vs approved drawing, Approved length, Approved qty/set, Validated on – written by
 *   the weekly check / Admin, NEVER by the app: a push writes only ranges of app-owned columns, so these cells stay
 *   exactly as they are.
 * Rows are keyed by Order + Mark (the section decides only when a mark comes more than once). A row is updated in place,
 * a new mark is appended at the bottom, and a mark gone from the app is never deleted – its Balance basis reads
 * "REMOVED IN APP" so its validation history stays.
 */
import { markKey, sectionCompact, text, num } from './parse';

export const APP_OWNED_HEADERS = [
  'Order',
  'Mark',
  'Section',
  'Length mm',
  'Qty/set',
  'Sets',
  'Total qty',
  'kg/m',
  'Unit wt kg',
  'Total wt kg',
  'Description',
  'Approved drg id',
  'Prod drg id',
  'PD page',
  'Legacy uid',
  'Legacy drawing (Grid)',
  'Approved drawing (open)',
  'Production drawing (open)',
  'Dispatched',
  'Balance qty',
  'Balance wt kg',
  'Balance basis',
  'App last synced',
] as const;
export const VALIDATION_HEADERS = ['App BOM issue', 'Check vs approved drawing', 'Approved length', 'Approved qty/set', 'Validated on'] as const;
/** Headers added at the end when missing (in this order). */
export const NEW_HEADERS = ['App last synced', 'Validated on'] as const;
export const REMOVED_IN_APP = 'REMOVED IN APP';

const hk = (s: unknown) =>
  String(s ?? '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
const APP_SET = new Set(APP_OWNED_HEADERS.map(hk));
const VAL_SET = new Set(VALIDATION_HEADERS.map(hk));

/** Value of one app-owned cell: a number, a text, a link (label + url), or undefined = leave the sheet's cell as it is. */
export type PushValue = number | string | null | { label: string; url: string | null } | undefined;

/** One app line (a BOM mark of an order), values by app-owned header. */
export interface AppRegisterLine {
  orderId: number;
  mark: string;
  section: string | null;
  values: Partial<Record<(typeof APP_OWNED_HEADERS)[number], PushValue>>;
}

export interface SheetGrid {
  /** Row 1 (header) as text. */
  header: string[];
  /** Data rows (row 2 onwards) as displayed values. */
  rows: unknown[][];
}

export interface PushWrite {
  /** A1 range on the tab, e.g. "A5:P5" (the caller adds the quoted tab name). */
  range: string;
  values: (string | number | null)[][];
}

export interface PushPlan {
  writes: PushWrite[];
  /** Header cells added at the end (A1 ranges inside writes too). */
  addedHeaders: string[];
  updated: number;
  appended: number;
  markedRemoved: number;
  /** Rows needed on the tab (header + data) after the push – the caller grows the grid when smaller. */
  rowsNeeded: number;
  colsNeeded: number;
}

export function colLetter(i: number): string {
  let s = '';
  let n = i + 1;
  while (n > 0) {
    const m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

/** A value as written with valueInputOption USER_ENTERED: links as HYPERLINK formulas, text never read as a formula. */
export function cellOut(v: PushValue): string | number | null {
  if (v === undefined || v === null) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'object') {
    if (!v.url) return v.label;
    const q = (s: string) => s.replace(/"/g, '""');
    return `=HYPERLINK("${q(v.url)}","${q(v.label)}")`;
  }
  return /^[=+\-@']/.test(v) ? `'${v}` : v;
}

/** Contiguous runs of column indexes. */
function runs(cols: number[]): number[][] {
  const out: number[][] = [];
  for (const c of [...cols].sort((a, b) => a - b)) {
    const last = out[out.length - 1];
    if (last && last[last.length - 1] === c - 1) last.push(c);
    else out.push([c]);
  }
  return out;
}

/**
 * Pairs sheet rows with app lines by order + mark; when a mark comes more than once, by section first, then in order.
 * Returns app line index -> sheet row index (0-based data row), and the sheet rows without an app line.
 */
export function pairRows(sheet: { orderId: number | null; mark: string | null; section: string | null }[], app: AppRegisterLine[]) {
  const group = <T,>(xs: T[], key: (x: T) => string | null) => {
    const m = new Map<string, number[]>();
    xs.forEach((x, i) => {
      const k = key(x);
      if (k) m.set(k, [...(m.get(k) ?? []), i]);
    });
    return m;
  };
  const sk = group(sheet, (r) => (r.orderId && r.mark ? `${r.orderId}|${markKey(r.mark)}` : null));
  const ak = group(app, (a) => `${a.orderId}|${markKey(a.mark)}`);
  const appToSheet = new Map<number, number>();
  for (const [k, ai] of ak) {
    const si = [...(sk.get(k) ?? [])];
    const free = new Set(si);
    // Same section first, then by order of appearance.
    for (const a of ai) {
      const s = si.find((x) => free.has(x) && sectionCompact(sheet[x].section) === sectionCompact(app[a].section));
      if (s !== undefined && (ai.length > 1 || si.length > 1)) {
        appToSheet.set(a, s);
        free.delete(s);
      }
    }
    for (const a of ai) {
      if (appToSheet.has(a)) continue;
      const s = si.find((x) => free.has(x));
      if (s === undefined) continue;
      appToSheet.set(a, s);
      free.delete(s);
    }
  }
  const used = new Set(appToSheet.values());
  const orphan = sheet.map((_, i) => i).filter((i) => !used.has(i) && sheet[i].orderId && sheet[i].mark);
  return { appToSheet, orphan };
}

/**
 * The push: which app-owned ranges to write. Never a validation column, never a row deleted. `orders` limits the
 * "REMOVED IN APP" marking to the orders the app sent lines for (an order the app did not look at is left alone).
 */
export function planPush(grid: SheetGrid, app: AppRegisterLine[], now: string, orders?: ReadonlySet<number>): PushPlan {
  const header = [...grid.header];
  const addedHeaders: string[] = [];
  const writes: PushWrite[] = [];
  const idx = new Map<string, number>();
  header.forEach((h, i) => {
    const k = hk(h);
    // A header that appears twice ("Legacy drawing (Grid)"): every copy is written with the same value.
    if (k) idx.set(`${k}#${[...idx.keys()].filter((x) => x.startsWith(`${k}#`)).length}`, i);
  });
  const colsOf = (h: string) => [...idx.entries()].filter(([k]) => k.startsWith(`${hk(h)}#`)).map(([, i]) => i);
  for (const h of NEW_HEADERS) {
    if (colsOf(h).length) continue;
    const i = header.length;
    header.push(h);
    idx.set(`${hk(h)}#0`, i);
    addedHeaders.push(h);
    writes.push({ range: `${colLetter(i)}1`, values: [[h]] });
  }
  // App-owned columns present on the tab (a missing one other than the new ones is simply not written).
  const appCols = new Map<number, (typeof APP_OWNED_HEADERS)[number]>();
  for (const h of APP_OWNED_HEADERS) for (const i of colsOf(h)) if (!VAL_SET.has(hk(header[i])) && APP_SET.has(hk(header[i]))) appCols.set(i, h);

  const at = (r: unknown[], h: string) => {
    const c = colsOf(h)[0];
    return c === undefined ? null : r[c];
  };
  const sheet = grid.rows.map((r) => ({ orderId: num(at(r, 'Order')), mark: text(at(r, 'Mark')), section: text(at(r, 'Section')) }));
  const { appToSheet, orphan } = pairRows(sheet, app);

  const rowWrites = (rowNo: number, vals: Map<number, PushValue>) => {
    const cols = [...vals.keys()].filter((c) => vals.get(c) !== undefined);
    for (const run of runs(cols)) {
      writes.push({ range: `${colLetter(run[0])}${rowNo}:${colLetter(run[run.length - 1])}${rowNo}`, values: [run.map((c) => cellOut(vals.get(c)))] });
    }
  };
  const valuesFor = (a: AppRegisterLine) => {
    const m = new Map<number, PushValue>();
    for (const [c, h] of appCols) m.set(c, h === 'App last synced' ? now : h === 'Order' ? a.orderId : h === 'Mark' ? a.mark : a.values[h]);
    return m;
  };

  let updated = 0;
  let appended = 0;
  let markedRemoved = 0;
  let nextRow = grid.rows.length + 2; // sheet row no. after the last data row
  // Trailing blank rows: append after the last row that has an order or mark.
  for (let i = grid.rows.length - 1; i >= 0; i--) {
    if (sheet[i].orderId || sheet[i].mark || grid.rows[i].some((c) => text(c) !== null)) break;
    nextRow = i + 2;
  }
  app.forEach((a, ai) => {
    const si = appToSheet.get(ai);
    if (si !== undefined) {
      rowWrites(si + 2, valuesFor(a));
      updated++;
    } else {
      rowWrites(nextRow++, valuesFor(a));
      appended++;
    }
  });
  const basisCol = colsOf('Balance basis')[0];
  const syncedCol = colsOf('App last synced')[0];
  for (const si of orphan) {
    const o = sheet[si].orderId!;
    if (orders && !orders.has(o)) continue;
    if (basisCol === undefined) continue;
    if (text(grid.rows[si][basisCol]) === REMOVED_IN_APP) continue;
    const m = new Map<number, PushValue>([[basisCol, REMOVED_IN_APP]]);
    if (syncedCol !== undefined) m.set(syncedCol, now);
    rowWrites(si + 2, m);
    markedRemoved++;
  }
  return { writes, addedHeaders, updated, appended, markedRemoved, rowsNeeded: nextRow - 1, colsNeeded: header.length };
}

/** True when no write touches a validation column (the guarantee, checked again before every push). */
export function touchesValidation(plan: PushPlan, header: string[]): string | null {
  const full = [...header, ...plan.addedHeaders];
  const valCols = new Set(full.map((h, i) => (VAL_SET.has(hk(h)) ? i : -1)).filter((i) => i >= 0));
  const colIdx = (s: string) => [...s].reduce((n, ch) => n * 26 + (ch.charCodeAt(0) - 64), 0) - 1;
  for (const w of plan.writes) {
    const m = w.range.match(/^([A-Z]+)(\d+)(?::([A-Z]+)\d+)?$/);
    if (!m) return `bad range ${w.range}`;
    if (m[2] === '1') continue; // header cells (added headers only)
    const a = colIdx(m[1]);
    const b = colIdx(m[3] ?? m[1]);
    for (let c = a; c <= b; c++) if (valCols.has(c)) return `${w.range} touches validation column "${full[c]}"`;
  }
  return null;
}
