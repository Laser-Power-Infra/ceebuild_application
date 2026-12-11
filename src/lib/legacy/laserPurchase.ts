/**
 * Project purchase history (Laser) – rule 245 (Puja 11-12-2026: "Refer this sheet, create a new tab and map it as the
 * project historical purchase data"). Pure rules, client-safe; tests: tests/laserPurchaseHist.test.ts.
 *
 * Source: Google Sheet "Project Purchase Execution Tracking – Power BI Data" = Laser Power & Infra's Power BI report
 * PROJECT PURCHASE EXECUTION TRACKING (Laser's purchase orders to its vendors; Ceebuild's own orders are Laser POs with
 * the same nos., e.g. OZ26826-003, N926Y-00023). Values are in Rs crore as exported (ORDER VALUE 0.0015 = Rs 0.15 L = Rs 15,000).
 *
 * - Every tab is loaded as-is: row 1 = header, each cell kept under "<column letter>:<header>" – duplicate header names
 *   (PO detail has NET ORD QTY three times) stay apart by their position. About and Summaries & Lists are raw rows
 *   (keyed by the column letter) with the block title of the stacked small tables kept.
 * - A VRNO maps to an app order only when exactly one order fits by PO no. (poNoKey) or a saved order ref alias
 *   (order_ref_aliases); none = "not a Ceebuild order", several = unmapped (never guessed).
 * - Value columns (VALUE / VAL / Investment in Pipeline) are "Rs Cr", except a column that reads as rupees against its
 *   rate × qty in the same tab (BOQ cost vs sale) – decided from the data, shown with the column.
 * - The same file (sha-256) is never loaded twice; a newer snapshot is added beside the older ones.
 */
import { poNoKey } from '@/lib/orders/poNumber';

export const LASER_PURCHASE_SOURCE = 'Project Purchase Execution Tracking – Power BI Data';
export const LASER_PURCHASE_FILE = `${LASER_PURCHASE_SOURCE}.xlsx`;
export const LASER_PURCHASE_HREF = '/sales/laser-purchases';
export const LASER_PURCHASE_MIGRATION = '20261219140000_laser_purchase_history';
/** Power BI's load limit seen on ONE PAGER - PO Detail (About tab, snapshot 09-12-2026). */
export const PO_DETAIL_LIMIT = 998;

export type Cell = string | number | boolean | null;

export interface TabSpec {
  key: string;
  label: string;
  /** Sheet name as in the workbook. */
  sheet: string;
  /** No header row: rows kept as-is by column letter (block titles kept). */
  raw?: boolean;
}

/** The workbook's tabs in page order (inner tabs of /sales/laser-purchases). Unknown sheets are loaded after these. */
export const LASER_TABS: TabSpec[] = [
  { key: 'po-detail', label: 'PO detail', sheet: 'ONE PAGER - PO Detail' },
  { key: 'pending-di', label: 'PO pending DI', sheet: 'HOME - PO Pending DI' },
  { key: 'bal-mc', label: 'Bal MC vs contract', sheet: 'BAL MC AG CONTRACT' },
  { key: 'pending-grn', label: 'Pending GRN vs DI', sheet: 'PENDING GRN AG DI' },
  { key: 'bal-offer', label: 'Bal offer vs MC', sheet: 'BAL OFFER AG MC' },
  { key: 'bal-insp', label: 'Bal inspection vs offer', sheet: 'BAL INSP AG OFFER' },
  { key: 'bal-di', label: 'Bal DI vs IC', sheet: 'BAL DI AG IC' },
  { key: 'unapp-mc', label: 'Unapproved MC', sheet: 'UN APP MC (Planning)' },
  { key: 'boq', label: 'BOQ', sheet: 'ONE PAGER - BOQ' },
  { key: 'boq-cost-sale', label: 'BOQ cost vs sale', sheet: 'BOQ - Cost vs Sale' },
  { key: 'boq-not-linked', label: 'ERP item not linked', sheet: 'BOQ - ERP Item Not Linked' },
  { key: 'boq-loa', label: 'LOA value', sheet: 'BOQ - LOA Value' },
  { key: 'party', label: 'Party', sheet: 'ONE PAGER - Party' },
  { key: 'summaries', label: 'Summaries & lists', sheet: 'Summaries & Lists', raw: true },
  { key: 'about', label: 'About', sheet: 'About', raw: true },
];

const sheetKey = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
export const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'tab';

/** Spec of a workbook sheet / n8n tab name (sheet name, key or label); unknown = its own tab keyed by the name. */
export function tabSpecFor(name: string): TabSpec {
  const k = sheetKey(name);
  const hit = LASER_TABS.find((t) => sheetKey(t.sheet) === k || sheetKey(t.key) === k || sheetKey(t.label) === k);
  return hit ?? { key: `x-${slug(name)}`, label: name.trim(), sheet: name.trim() };
}

// ------------------------------------------------------------------ columns

export interface LpCol {
  /** 0-based column position. */
  pos: number;
  /** Sheet column letter (A, B … AA). */
  letter: string;
  /** Header as in the sheet ('' when blank). */
  name: string;
  /** Key of the cell in data: "<letter>:<header>". */
  key: string;
  /** A value column (VALUE / VAL / Investment in Pipeline). */
  value?: boolean;
  /** Unit of a value column: Rs Cr (as exported) or Rs (reads as rate × qty in rupees). */
  unit?: 'Rs Cr' | 'Rs' | null;
}

export function colLetter(i: number): string {
  let n = i + 1;
  let s = '';
  while (n > 0) {
    const m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}
export function letterIndex(l: string): number {
  let n = 0;
  for (const ch of l.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}
/** Position of a data key ("AB:BAL CIP" or "AB") – keys sort by it. */
export const keyPos = (k: string) => letterIndex(k.split(':')[0]);

const clean = (v: unknown) => String(v ?? '').replace(/\s+/g, ' ').trim();
export const normHead = (s: string) => s.toUpperCase().replace(/[^A-Z0-9%]+/g, ' ').trim();

/** Header row -> columns; a name used more than once is listed in dupNames (each keeps its own position). */
export function parseHeader(cells: readonly unknown[]): { cols: LpCol[]; dupNames: string[] } {
  let last = -1;
  cells.forEach((c, i) => {
    if (clean(c)) last = i;
  });
  const cols: LpCol[] = [];
  const seen = new Map<string, number>();
  for (let i = 0; i <= last; i++) {
    const name = clean(cells[i]);
    const letter = colLetter(i);
    cols.push({ pos: i, letter, name, key: `${letter}:${name}` });
    if (name) seen.set(name, (seen.get(name) ?? 0) + 1);
  }
  return { cols, dupNames: [...seen].filter(([, n]) => n > 1).map(([s]) => s) };
}

/** One data row as stored (empty cells left out); null when the row is empty. Cells past the header = letter only. */
export function rowData(cols: readonly LpCol[], cells: readonly Cell[]): Record<string, Cell> | null {
  const out: Record<string, Cell> = {};
  let any = false;
  cells.forEach((c, i) => {
    if (c === null || c === undefined || (typeof c === 'string' && !c.trim())) return;
    out[cols[i]?.key ?? colLetter(i)] = c;
    any = true;
  });
  return any ? out : null;
}

/** Raw row (About, Summaries & Lists): cells by column letter. */
export const rawData = (cells: readonly Cell[]) => rowData([], cells);

/** Cells of a stored row in column order ([key, value]). */
export const dataEntries = (data: Record<string, Cell>) => Object.entries(data).sort((a, b) => keyPos(a[0]) - keyPos(b[0]));

// ------------------------------------------------------------------ cell values

const NUMERIC = /^-?(?:\d{1,3}(?:,\d{2,3})+|\d+)(?:\.\d+)?$/;
/** NUL characters dropped (Postgres jsonb / text cannot hold them). */
const noNul = (s: string) => s.split(String.fromCharCode(0)).join('');
/** A value posted by n8n / typed: numbers stay numbers, numeric text ("1,234.5") becomes a number unless it is a code
 * with a leading zero ("00123"); text trimmed; blank = null. */
export function cellOf(v: unknown): Cell {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'boolean') return v;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString().slice(0, 10);
  if (typeof v === 'object') return JSON.stringify(v);
  const s = noNul(String(v)).trim();
  if (!s) return null;
  if (NUMERIC.test(s) && !/^-?0\d/.test(s)) return Number(s.replace(/,/g, ''));
  return s;
}

/** One SheetJS cell as stored: numbers as numbers, dates / errors as the text the sheet shows, text trimmed. */
export function xlsxCell(c: { t?: string; v?: unknown; w?: string } | undefined | null): Cell {
  if (!c || c.t === 'z') return null;
  if (c.t === 'n') return typeof c.v === 'number' && Number.isFinite(c.v) ? c.v : null;
  if (c.t === 'b') return !!c.v;
  if (c.t === 'd') return c.w?.trim() || (c.v instanceof Date && !Number.isNaN(c.v.getTime()) ? c.v.toISOString().slice(0, 10) : null);
  if (c.t === 'e') return c.w?.trim() || '#ERROR';
  // Text as in the sheet (only trimmed; NUL characters dropped – the DB cannot store them).
  const s = noNul(String(c.v ?? c.w ?? '')).trim();
  return s || null;
}

export const num = (v: Cell | undefined): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

// ------------------------------------------------------------------ fields and value columns

const FIELD_NAMES = {
  vrno: ['VRNO', 'VR NO', 'PO NO', 'PO NUMBER', 'PO'],
  itemCode: ['ITEM CODE', 'ERP ITEM CODE', 'COST CODE'],
  itemName: ['ITEM NAME', 'ERP ITEM NAME', 'ITEM DESCRIPTION', 'DESCRIPTION'],
  uom: ['UM', 'AUM', 'UOM', 'UNITS', 'UNIT'],
  party: ['ACC NAME', 'PARTY NAME', 'PARTY', 'VENDOR NAME', 'VENDOR', 'SUPPLIER NAME', 'SUPPLIER', 'ACCOUNT NAME'],
} as const;
export type LpField = keyof typeof FIELD_NAMES;

/** Position of the VRNO / item code / item name / unit / party columns (first name in the list's order that is there). */
export function fieldCols(cols: readonly LpCol[]): Partial<Record<LpField, number>> {
  const out: Partial<Record<LpField, number>> = {};
  for (const f of Object.keys(FIELD_NAMES) as LpField[]) {
    for (const n of FIELD_NAMES[f]) {
      const c = cols.find((x) => normHead(x.name) === n);
      if (c) {
        out[f] = c.pos;
        break;
      }
    }
  }
  return out;
}

/** VALUE / VAL / Investment in Pipeline columns (not RATE, not QTY). */
export function isValueHeader(name: string): boolean {
  const n = normHead(name);
  if (!n || /(^| )RATE( |$)/.test(n)) return false;
  return /(^| )VAL(UE)?( |$)/.test(n) || /INVESTMENT|PIPELINE/.test(n);
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : null;
};

/**
 * Value columns with their unit. Default "Rs Cr" (the report exports crore). A value column that has a rate and a qty
 * column in the same tab is checked against them: median of value / (rate × qty) ≈ 1 = "Rs", ≈ 1e-7 = "Rs Cr".
 * The rate is the RATE column sharing the value's first word (COST VALUE ↔ COST RATE), else the only / first RATE.
 */
export function withUnits(cols: readonly LpCol[], rows: readonly Record<string, Cell>[]): LpCol[] {
  const rates = cols.filter((c) => /(^| )RATE( |$)/.test(normHead(c.name)));
  const qtys = cols.filter((c) => /(^| )QTY( |$)/.test(normHead(c.name)));
  const qty = qtys.find((c) => /COSTING|BOQ/.test(normHead(c.name))) ?? qtys[0];
  return cols.map((c) => {
    if (!isValueHeader(c.name)) return { ...c };
    let unit: 'Rs Cr' | 'Rs' = 'Rs Cr';
    const first = normHead(c.name).split(' ')[0];
    const rate = rates.find((r) => normHead(r.name).split(' ')[0] === first) ?? rates[0];
    if (rate && qty) {
      const ratios: number[] = [];
      for (const r of rows) {
        const v = num(r[c.key]);
        const p = num(r[rate.key]);
        const q = num(r[qty.key]);
        if (v && p && q) ratios.push(v / (p * q));
      }
      const m = median(ratios);
      if (m !== null && Math.abs(m - 1) <= 0.05) unit = 'Rs';
      else if (m !== null && Math.abs(m * 1e7 - 1) <= 0.05) unit = 'Rs Cr';
    }
    return { ...c, value: true, unit };
  });
}

/** Column heading as on the page: the sheet's name, "(Rs Cr)" / "(Rs)" on value columns; blank header = its letter. */
export const colLabel = (c: Pick<LpCol, 'name' | 'letter' | 'unit'>) => `${c.name || `Col ${c.letter}`}${c.unit ? ` (${c.unit})` : ''}`;

const IN = (n: number, digits: number) => n.toLocaleString('en-IN', { maximumFractionDigits: digits });
/** A crore figure as exported: "Rs 0.0015 Cr" (up to 6 decimals – small POs are 0.0001 Cr). */
export const fmtCr = (n: number | null | undefined) => (n === null || n === undefined ? '–' : `Rs ${IN(n, 6)} Cr`);
/** A value column's figure in its own unit: "Rs 0.0015 Cr" (crore as exported) or "Rs 20,00,000" (rupees). */
export const fmtValue = (n: number | null | undefined, unit: LpCol['unit']) => (unit === 'Rs' ? (n === null || n === undefined ? '–' : `Rs ${IN(n, 2)}`) : fmtCr(n));
/** The same figure in lakh, for the hover line: 0.0015 Cr = 0.15 L … 1 Cr = 100 L. */
export const crToLakh = (n: number) => n * 100;
export const fmtLakhOfCr = (n: number | null | undefined) => (n === null || n === undefined ? '' : `≈ Rs ${IN(crToLakh(n), 2)} L`);
/** One cell for the table: numbers en-IN (crore up to 6 decimals, else 3), text as-is. */
export function fmtCell(v: Cell | undefined, unit?: LpCol['unit']): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return IN(v, unit === 'Rs Cr' ? 6 : unit === 'Rs' ? 2 : 3);
  return String(v);
}

// ------------------------------------------------------------------ tabs -> records

export interface LpRecord {
  /** Sheet row number (header = 1). */
  rowNo: number;
  block: string | null;
  /** A block title row of a raw tab. */
  title?: boolean;
  data: Record<string, Cell>;
  vrno: string | null;
  itemCode: string | null;
  itemName: string | null;
  uom: string | null;
  party: string | null;
}

export interface LpTabPlan {
  spec: TabSpec;
  cols: LpCol[];
  dupNames: string[];
  records: LpRecord[];
  /** Header problems for the dry run (blank header, no VRNO …). */
  headerNotes: string[];
}

const text = (v: Cell | undefined) => (v === null || v === undefined ? null : String(v).trim() || null);

/**
 * Raw rows of a stacked tab (Summaries & Lists): a row whose only filled cell is text, at the start or after an empty
 * row, is a block title; the rows under it carry that title. Empty rows are not stored.
 */
export function splitBlocks(
  rows: readonly { rowNo: number; cells: readonly Cell[] }[],
  /** A later batch of the same tab (n8n): the block still open and no title check on its first row. */
  from: { block?: string | null; continued?: boolean } = {},
): { rowNo: number; cells: readonly Cell[]; block: string | null; title: boolean }[] {
  const out: { rowNo: number; cells: readonly Cell[]; block: string | null; title: boolean }[] = [];
  let block: string | null = from.block ?? null;
  let afterBlank = !from.continued;
  for (const r of rows) {
    const filled = r.cells.filter((c) => c !== null && c !== undefined && !(typeof c === 'string' && !c.trim()));
    if (!filled.length) {
      afterBlank = true;
      continue;
    }
    const title = afterBlank && filled.length === 1 && typeof filled[0] === 'string';
    if (title) block = String(filled[0]).trim();
    out.push({ rowNo: r.rowNo, cells: r.cells, block, title });
    afterBlank = false;
  }
  return out;
}

/**
 * One tab of the workbook as it will be stored. rows[0] = sheet row `firstRowNo` (1 for a sheet starting at A1).
 * Header tabs: rows[0] is the header (or `opts.header` is, and every row is data – a later n8n batch); raw tabs: every
 * row with its block.
 */
export function planTab(sheetName: string, rows: readonly (readonly Cell[])[], firstRowNo = 1, opts: { header?: readonly Cell[]; block?: string | null; continued?: boolean } = {}): LpTabPlan {
  const spec = tabSpecFor(sheetName);
  const numbered = rows.map((cells, i) => ({ rowNo: firstRowNo + i, cells }));
  if (spec.raw) {
    const records = splitBlocks(numbered, opts).map((r) => ({ rowNo: r.rowNo, block: r.block, title: r.title, data: rawData(r.cells)!, vrno: null, itemCode: null, itemName: null, uom: null, party: null }));
    return { spec, cols: [], dupNames: [], records, headerNotes: [] };
  }
  const headCells = opts.header ?? numbered[0]?.cells ?? [];
  const body = opts.header ? numbered : numbered.slice(1);
  const { cols: bare, dupNames } = parseHeader(headCells);
  const datas = body.map((r) => ({ rowNo: r.rowNo, data: rowData(bare, r.cells) })).filter((r): r is { rowNo: number; data: Record<string, Cell> } => !!r.data);
  const cols = withUnits(bare, datas.map((d) => d.data));
  const f = fieldCols(cols);
  const at = (d: Record<string, Cell>, p: number | undefined) => (p === undefined ? null : text(d[cols[p].key]));
  const records = datas.map((d) => ({ rowNo: d.rowNo, block: null, data: d.data, vrno: at(d.data, f.vrno), itemCode: at(d.data, f.itemCode), itemName: at(d.data, f.itemName), uom: at(d.data, f.uom), party: at(d.data, f.party) }));
  const headerNotes: string[] = [];
  if (!cols.length) headerNotes.push('no header in row 1');
  const blank = cols.filter((c) => !c.name).map((c) => c.letter);
  if (blank.length) headerNotes.push(`blank header in column(s) ${blank.join(', ')} – kept by letter`);
  if (dupNames.length) headerNotes.push(`same name in several columns: ${dupNames.join(', ')} – kept apart by column position`);
  if (f.vrno === undefined && !['party', 'boq', 'boq-cost-sale', 'boq-not-linked', 'boq-loa'].includes(spec.key)) headerNotes.push('no VRNO column – rows not mapped to orders');
  return { spec, cols, dupNames, records, headerNotes };
}

// ------------------------------------------------------------------ PO no. -> app order

export interface PoIndex {
  byPo: Map<string, Set<number>>;
  byAlias: Map<string, Set<number>>;
}
const addTo = (m: Map<string, Set<number>>, k: string, id: number) => {
  if (!k) return;
  const s = m.get(k) ?? new Set<number>();
  s.add(id);
  m.set(k, s);
};
/** Orders by poNoKey(PO no.); order ref aliases by their saved key and by poNoKey of the alias text. */
export function buildPoIndex(orders: readonly { id: number; poNumber: string | null }[], aliases: readonly { aliasKey: string | null; alias?: string | null; orderId: number }[]): PoIndex {
  const byPo = new Map<string, Set<number>>();
  const byAlias = new Map<string, Set<number>>();
  for (const o of orders) addTo(byPo, poNoKey(o.poNumber), o.id);
  for (const a of aliases) {
    addTo(byAlias, String(a.aliasKey ?? '').toUpperCase().replace(/[^A-Z0-9]/g, ''), a.orderId);
    if (a.alias) addTo(byAlias, poNoKey(a.alias), a.orderId);
  }
  return { byPo, byAlias };
}

/** VRNO comparison key (poNoKey), null when blank. */
export const poKeyOf = (vrno: string | null | undefined) => poNoKey(vrno) || null;

export type MapState = 'MAPPED' | 'AMBIGUOUS' | 'NONE' | 'BLANK';
export interface PoMap {
  key: string | null;
  orderId: number | null;
  state: MapState;
  basis: string | null;
}
export const MAP_NONE = 'Not a Ceebuild order – no app order with this PO no.';

/** VRNO -> app order: exactly one order by PO no. / order ref alias = mapped; none = not ours; several = never guessed. */
export function mapPo(vrno: string | null | undefined, idx: PoIndex): PoMap {
  const key = poNoKey(vrno);
  if (!key) return { key: null, orderId: null, state: 'BLANK', basis: null };
  const po = idx.byPo.get(key) ?? new Set<number>();
  const al = idx.byAlias.get(key) ?? new Set<number>();
  const ids = [...new Set([...po, ...al])].sort((a, b) => a - b);
  if (!ids.length) return { key, orderId: null, state: 'NONE', basis: MAP_NONE };
  if (ids.length > 1) return { key, orderId: null, state: 'AMBIGUOUS', basis: `Not mapped – ${ids.length} app orders fit (#${ids.join(', #')}), not guessed` };
  return { key, orderId: ids[0], state: 'MAPPED', basis: po.size ? 'Ceebuild order – same PO no.' : 'Ceebuild order – order ref alias' };
}

export interface MapStats {
  pos: number;
  mapped: number;
  none: number;
  ambiguous: number;
  /** VRNO -> order id of the mapped POs. */
  mappedPos: Map<string, number>;
  ambiguousPos: Map<string, string>;
}
/** Distinct PO nos. of a set of records and how they mapped. */
export function mapStats(rows: readonly { vrno: string | null }[], idx: PoIndex): MapStats {
  const seen = new Map<string, { vrno: string; m: PoMap }>();
  for (const r of rows) {
    const m = mapPo(r.vrno, idx);
    if (m.key && !seen.has(m.key)) seen.set(m.key, { vrno: r.vrno!, m });
  }
  const s: MapStats = { pos: seen.size, mapped: 0, none: 0, ambiguous: 0, mappedPos: new Map(), ambiguousPos: new Map() };
  for (const { vrno, m } of seen.values()) {
    if (m.state === 'MAPPED') {
      s.mapped++;
      s.mappedPos.set(vrno, m.orderId!);
    } else if (m.state === 'AMBIGUOUS') {
      s.ambiguous++;
      s.ambiguousPos.set(vrno, m.basis!);
    } else s.none++;
  }
  return s;
}

// ------------------------------------------------------------------ snapshots

export interface SnapshotRef {
  id: number;
  fileHash: string | null;
  snapshotDate: string;
  loadedAt: string;
  loadedBy: string | null;
}
/** Same file already loaded (same sha-256) = that snapshot; nothing is loaded again. */
export const duplicateSnapshot = (hash: string | null | undefined, existing: readonly SnapshotRef[]): SnapshotRef | null => (hash ? existing.find((e) => e.fileHash === hash) ?? null : null);

const MON: Record<string, number> = { JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6, JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12 };
const ymdOf = (y: number, m: number, d: number) => {
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d ? `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}` : null;
};
const DATE_RE = /\b(\d{4})-(\d{1,2})-(\d{1,2})\b|\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})\b|\b(\d{1,2})[-\s]([A-Za-z]{3,9})[-\s,]+(\d{4})\b/g;
/** All dates written in a text (yyyy-mm-dd, dd-mm-yyyy, dd/mm/yyyy, 09-Dec-2026, 9 December 2026). */
export function datesIn(t: string): string[] {
  const out: string[] = [];
  for (const m of t.matchAll(DATE_RE)) {
    const d = m[1] ? ymdOf(+m[1], +m[2], +m[3]) : m[4] ? ymdOf(+m[6], +m[5], +m[4]) : ymdOf(+m[9], MON[m[8].toUpperCase().slice(0, 3)] ?? 0, +m[7]);
    if (d) out.push(d);
  }
  return out;
}
/** A typed / posted snapshot date (yyyy-mm-dd, dd-mm-yyyy, 09-Dec-2026) as yyyy-mm-dd; null when not a date. */
export const normDate = (s: unknown) => (typeof s === 'string' ? datesIn(s.trim())[0] ?? null : null);

/** Snapshot date from the About tab: a line naming snapshot / as on / refresh, else the only date in it; else null. */
export function snapshotDateFromAbout(lines: readonly string[]): string | null {
  for (const l of lines) if (/snapshot|as on|as of|refresh|data date|extracted|exported/i.test(l)) {
    const d = datesIn(l)[0];
    if (d) return d;
  }
  const all = [...new Set(lines.flatMap((l) => datesIn(l)))];
  return all.length === 1 ? all[0] : null;
}

/** The "may be cut at 998 rows" warning for PO detail (row count at Power BI's limit, or the About note says so). */
export function cutWarning(poDetailRows: number | null, aboutLines: readonly string[] = []): string | null {
  const said = aboutLines.find((l) => /po detail/i.test(l) && /cut|limit/i.test(l));
  const atLimit = poDetailRows !== null && poDetailRows >= PO_DETAIL_LIMIT - 8 && poDetailRows <= PO_DETAIL_LIMIT + 2;
  if (!said && !atLimit) return null;
  return `ONE PAGER - PO Detail has ${poDetailRows ?? '?'} rows: may be cut at Power BI's load limit (${PO_DETAIL_LIMIT}) – POs beyond it are not in that tab (Bal MC vs contract / PO pending DI list more POs).`;
}

/** Text of the raw rows of a tab, one line per row (About notes). */
export const rowLines = (records: readonly Pick<LpRecord, 'data'>[]) => records.map((r) => dataEntries(r.data).map(([, v]) => String(v ?? '')).join(' ').trim()).filter(Boolean);

// ------------------------------------------------------------------ page helpers

type ColMeta = Pick<LpCol, 'letter' | 'name' | 'value' | 'unit'>;
/** The order value column of a tab (first value column naming ORDER, else the first value column). */
export const orderValueCol = <C extends ColMeta>(cols: readonly C[]): C | null => cols.find((c) => c.value && /ORDER/.test(normHead(c.name))) ?? cols.find((c) => c.value) ?? null;

/** Value columns shown as tiles: order value first, then balance / pipeline columns, then the rest (max `max`). */
export function tileValueCols<C extends ColMeta>(cols: readonly C[], max = 8): C[] {
  const vals = cols.filter((c) => c.value);
  const first = orderValueCol(vals);
  const bal = vals.filter((c) => c !== first && /(^| )BAL|INVESTMENT|PIPELINE/.test(normHead(c.name)));
  const rest = vals.filter((c) => c !== first && !bal.includes(c));
  return [...(first ? [first] : []), ...bal, ...rest].slice(0, max);
}

/** Inner tabs of a snapshot in page order: the known tabs first (LASER_TABS order), then any other sheet. */
export function tabsInOrder<M>(tabs: Record<string, M>): [string, M][] {
  const known = LASER_TABS.filter((t) => tabs[t.key]).map((t) => [t.key, tabs[t.key]] as [string, M]);
  const other = Object.entries(tabs).filter(([k]) => !LASER_TABS.some((t) => t.key === k));
  return [...known, ...other];
}
