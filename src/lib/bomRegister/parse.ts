/**
 * BOM Register (Google Sheet) link – pure rules (rule 251, Puja 14-12-2026). Client-safe; tests: tests/bomRegister.test.ts.
 *
 * The sheet "CEEBUILD - Open Orders Drawing & BOM Register" (tab "BOM Register"): the app fills only its own columns (push.ts, never
 * the validation columns), and nothing in the sheet changes the app BOM. Rows are kept in bom_register_rows (a mirror: upsert, rows gone
 * from the sheet are removed) and shown beside the app BOM on the order's BOM tab and Drawings & mapping tab. An approved
 * value goes into the BOM only by an Admin's "Apply approved value" (one line, confirm, through Fix line – edit_logs).
 *
 * Columns are matched by header text, never by position; numbers may come as text; cells may be blank; "Prod drg id"
 * may hold several ids.
 */

export type Cell = { v: unknown; link?: string | null };

export const REGISTER_FIELDS = {
  order: ['order'],
  mark: ['mark'],
  section: ['section'],
  lengthMm: ['length mm', 'length'],
  qtyPerSet: ['qty/set', 'qty per set'],
  sets: ['sets'],
  totalQty: ['total qty'],
  kgPerM: ['kg/m'],
  unitWtKg: ['unit wt kg'],
  totalWtKg: ['total wt kg'],
  description: ['description'],
  approvedDrgIds: ['approved drg id'],
  prodDrgIds: ['prod drg id'],
  pdPage: ['pd page'],
  legacyUid: ['legacy uid'],
  legacyDrawing: ['legacy drawing (grid)'],
  appBomIssue: ['app bom issue'],
  approvedOpen: ['approved drawing (open)'],
  prodOpen: ['production drawing (open)'],
  dispatched: ['dispatched'],
  balanceQty: ['balance qty'],
  balanceWtKg: ['balance wt kg'],
  balanceBasis: ['balance basis'],
  checkVsApproved: ['check vs approved drawing'],
  approvedLengthMm: ['approved length'],
  approvedQtyPerSet: ['approved qty/set'],
} as const;

export type RegisterField = keyof typeof REGISTER_FIELDS;

const headKey = (s: unknown) =>
  String(s ?? '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

/** Header text -> every column index carrying it (a header may appear twice, e.g. "Legacy drawing (Grid)"). */
export function mapHeader(header: readonly unknown[]): { cols: Partial<Record<RegisterField, number[]>>; missing: RegisterField[] } {
  const cols: Partial<Record<RegisterField, number[]>> = {};
  header.forEach((h, i) => {
    const k = headKey(h);
    for (const [f, names] of Object.entries(REGISTER_FIELDS) as [RegisterField, readonly string[]][]) {
      if ((names as readonly string[]).includes(k)) (cols[f] ??= []).push(i);
    }
  });
  const missing = (['order', 'mark'] as RegisterField[]).filter((f) => !cols[f]?.length);
  return { cols, missing };
}

/** A number from a cell value (number, or text with commas / spaces); blank / not a number = null. */
export function num(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const s = String(v).replace(/,/g, '').trim();
  if (!s || !/^-?\d*\.?\d+(e-?\d+)?$/i.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

export function text(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s ? s : null;
}

/** Ids from a cell: "62", 62, "274, 275", "274;275" -> [274, 275]; anything else ignored. */
export function ids(v: unknown): number[] {
  if (v === null || v === undefined) return [];
  if (typeof v === 'number') return Number.isInteger(v) && v > 0 ? [v] : [];
  const out: number[] = [];
  for (const p of String(v).split(/[,;/\s]+/)) {
    if (/^\d+$/.test(p) && Number(p) > 0 && !out.includes(Number(p))) out.push(Number(p));
  }
  return out;
}

export const markKey = (s: unknown) =>
  String(s ?? '')
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .trim();
export const sectionCompact = (s: unknown) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

export interface RegisterRow {
  sheetRowNo: number;
  /** Unique within the order: mark | section (| #n when the same mark and section come again). */
  rowKey: string;
  orderId: number;
  mark: string;
  section: string | null;
  lengthMm: number | null;
  qtyPerSet: number | null;
  sets: number | null;
  totalQty: number | null;
  kgPerM: number | null;
  unitWtKg: number | null;
  totalWtKg: number | null;
  description: string | null;
  approvedDrgIds: number[];
  prodDrgIds: number[];
  pdPage: number | null;
  legacyUid: string | null;
  legacyDrawingLabel: string | null;
  legacyDrawingUrl: string | null;
  appBomIssue: string | null;
  dispatched: number | null;
  balanceQty: number | null;
  balanceWtKg: number | null;
  balanceBasis: string | null;
  checkVsApproved: string | null;
  approvedLengthMm: number | null;
  approvedQtyPerSet: number | null;
}

export interface ParseResult {
  rows: RegisterRow[];
  /** Rows left out, with the sheet row no. and why. */
  skipped: { rowNo: number; why: string }[];
  missingColumns: RegisterField[];
}

const isUrl = (s: unknown): s is string => typeof s === 'string' && /^https?:\/\//i.test(s.trim());

/**
 * The sheet's grid (row 1 = header) -> register rows. `firstRowNo` = sheet row no. of grid[0]. A row without an order
 * no. or a mark is skipped (blank rows silently, others with the reason).
 */
export function parseRegister(grid: readonly (readonly Cell[])[], firstRowNo = 1): ParseResult {
  const header = (grid[0] ?? []).map((c) => c?.v);
  const { cols, missing } = mapHeader(header);
  if (missing.length) return { rows: [], skipped: [], missingColumns: missing };
  const at = (r: readonly Cell[], f: RegisterField): Cell | null => {
    for (const i of cols[f] ?? []) {
      const c = r[i];
      if (c && (text(c.v) !== null || c.link)) return c;
    }
    return null;
  };
  const v = (r: readonly Cell[], f: RegisterField) => at(r, f)?.v ?? null;
  const rows: RegisterRow[] = [];
  const skipped: ParseResult['skipped'] = [];
  const seen = new Map<string, number>();
  for (let i = 1; i < grid.length; i++) {
    const r = grid[i] ?? [];
    const rowNo = firstRowNo + i;
    if (!r.some((c) => c && text(c.v) !== null)) continue;
    const order = num(v(r, 'order'));
    const mark = text(v(r, 'mark'));
    if (!order || !Number.isInteger(order) || order <= 0) {
      skipped.push({ rowNo, why: `Order "${text(v(r, 'order')) ?? ''}" is not an order no.` });
      continue;
    }
    if (!mark) {
      skipped.push({ rowNo, why: 'Mark is blank' });
      continue;
    }
    const section = text(v(r, 'section'));
    const base = `${markKey(mark)}|${sectionCompact(section)}`;
    const n = (seen.get(`${order}#${base}`) ?? 0) + 1;
    seen.set(`${order}#${base}`, n);
    // Legacy drawing: the cell's link (either "Legacy drawing (Grid)" column), its label = the first text.
    let legacyUrl: string | null = null;
    let legacyLabel: string | null = null;
    for (const ci of cols.legacyDrawing ?? []) {
      const c = r[ci];
      if (!c) continue;
      legacyUrl ??= c.link && isUrl(c.link) ? c.link : isUrl(c.v) ? String(c.v).trim() : null;
      legacyLabel ??= isUrl(c.v) ? null : text(c.v);
    }
    rows.push({
      sheetRowNo: rowNo,
      rowKey: n > 1 ? `${base}#${n}` : base,
      orderId: order,
      mark,
      section,
      lengthMm: num(v(r, 'lengthMm')),
      qtyPerSet: num(v(r, 'qtyPerSet')),
      sets: num(v(r, 'sets')),
      totalQty: num(v(r, 'totalQty')),
      kgPerM: num(v(r, 'kgPerM')),
      unitWtKg: num(v(r, 'unitWtKg')),
      totalWtKg: num(v(r, 'totalWtKg')),
      description: text(v(r, 'description')),
      approvedDrgIds: ids(v(r, 'approvedDrgIds')),
      prodDrgIds: ids(v(r, 'prodDrgIds')),
      pdPage: num(v(r, 'pdPage')),
      legacyUid: text(v(r, 'legacyUid')),
      legacyDrawingLabel: legacyLabel,
      legacyDrawingUrl: legacyUrl,
      appBomIssue: text(v(r, 'appBomIssue')),
      dispatched: num(v(r, 'dispatched')),
      balanceQty: num(v(r, 'balanceQty')),
      balanceWtKg: num(v(r, 'balanceWtKg')),
      balanceBasis: text(v(r, 'balanceBasis')),
      checkVsApproved: text(v(r, 'checkVsApproved')),
      approvedLengthMm: num(v(r, 'approvedLengthMm')),
      approvedQtyPerSet: num(v(r, 'approvedQtyPerSet')),
    });
  }
  return { rows, skipped, missingColumns: [] };
}

// ------------------------------------------------------------------ sync plan (upsert + remove)

export interface SyncPlan {
  insert: RegisterRow[];
  update: RegisterRow[];
  unchanged: number;
  /** Stored keys no longer on the sheet ("<order>|<rowKey>"). */
  remove: string[];
}

export const storeKey = (r: { orderId: number; rowKey: string }) => `${r.orderId}|${r.rowKey}`;

/** What a sync does: new rows inserted, changed rows updated, rows no longer on the sheet removed. */
export function planSync(rows: readonly RegisterRow[], stored: ReadonlyMap<string, string>, sig: (r: RegisterRow) => string): SyncPlan {
  const plan: SyncPlan = { insert: [], update: [], unchanged: 0, remove: [] };
  const live = new Set<string>();
  for (const r of rows) {
    const k = storeKey(r);
    live.add(k);
    const old = stored.get(k);
    if (old === undefined) plan.insert.push(r);
    else if (old !== sig(r)) plan.update.push(r);
    else plan.unchanged++;
  }
  for (const k of stored.keys()) if (!live.has(k)) plan.remove.push(k);
  return plan;
}

/** Signature of a row's content (what decides "updated"). */
export const rowSig = (r: RegisterRow) => JSON.stringify({ ...r });

// ------------------------------------------------------------------ order view: register vs app BOM

export interface AppLine {
  pieceId: number;
  markNo: string;
  section: string | null;
  lengthMm: number | null;
  qtyPerSet: number | null;
}

/** Check text that needs attention: UPDATE / confirm / not checked. */
export const CHECK_ATTENTION = /\bUPDATE\b|confirm|not checked/i;

export interface Compared {
  reg: RegisterRow;
  app: AppLine | null;
  lengthDiffers: boolean;
  qtyDiffers: boolean;
  checkAttention: boolean;
  amber: boolean;
}

export interface OrderCompare {
  rows: Compared[];
  /** Register marks without an app BOM line. */
  onlyInRegister: string[];
  /** App BOM marks not in the register (only when the register has rows for the order). */
  onlyInApp: string[];
}

const differs = (a: number | null, b: number | null) => a !== null && b !== null && Math.abs(a - b) > 1e-6;

/**
 * Register rows of one order matched to the app BOM lines by mark (and section when the mark comes more than once).
 * Amber = the register's approved length / qty per set differs from the app BOM, or the check text says UPDATE /
 * confirm / not checked.
 */
export function compareOrder(reg: readonly RegisterRow[], app: readonly AppLine[]): OrderCompare {
  const byMark = new Map<string, AppLine[]>();
  for (const a of app) {
    const k = markKey(a.markNo);
    byMark.set(k, [...(byMark.get(k) ?? []), a]);
  }
  const used = new Set<number>();
  const rows: Compared[] = [...reg]
    .sort((a, b) => a.sheetRowNo - b.sheetRowNo)
    .map((r) => {
      const cands = (byMark.get(markKey(r.mark)) ?? []).filter((a) => !used.has(a.pieceId));
      const sec = sectionCompact(r.section);
      const hit = cands.length <= 1 ? cands[0] ?? null : cands.find((a) => sectionCompact(a.section) === sec) ?? cands[0];
      if (hit) used.add(hit.pieceId);
      const lengthDiffers = !!hit && differs(r.approvedLengthMm, hit.lengthMm);
      const qtyDiffers = !!hit && differs(r.approvedQtyPerSet, hit.qtyPerSet);
      const checkAttention = !!r.checkVsApproved && CHECK_ATTENTION.test(r.checkVsApproved);
      return { reg: r, app: hit ?? null, lengthDiffers, qtyDiffers, checkAttention, amber: lengthDiffers || qtyDiffers || checkAttention };
    });
  const onlyInRegister = [...new Set(rows.filter((x) => !x.app).map((x) => x.reg.mark))];
  const regMarks = new Set(reg.map((r) => markKey(r.mark)));
  const onlyInApp = reg.length ? [...new Set(app.filter((a) => !regMarks.has(markKey(a.markNo))).map((a) => a.markNo))] : [];
  return { rows, onlyInRegister, onlyInApp };
}

/** What "Apply approved value" would change on the app line (only the approved values that differ). */
export function applyChanges(c: Compared): { lengthMm?: number; qtyPerSet?: number } | null {
  if (!c.app) return null;
  const out: { lengthMm?: number; qtyPerSet?: number } = {};
  if (c.lengthDiffers && c.reg.approvedLengthMm !== null) out.lengthMm = c.reg.approvedLengthMm;
  if (c.qtyDiffers && c.reg.approvedQtyPerSet !== null) out.qtyPerSet = c.reg.approvedQtyPerSet;
  return Object.keys(out).length ? out : null;
}

/** Link to an app drawing (approved / production), with the page when the register names one. */
export const drawingHref = (id: number, page?: number | null) => `/api/drawings/open?id=${id}${page ? `&page=${page}` : ''}`;
