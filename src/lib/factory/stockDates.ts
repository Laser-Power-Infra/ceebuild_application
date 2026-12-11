// Factory › Stock dates (Puja 11-12-2026: "a date filter against since when the material is in stock, and the date of
// production entry wherever applicable"). Pure, tests in tests/stockListFilter.test.ts. Dates are YYYY-MM-DD (IST);
// a date that is not on record stays null (shown "–"), never made up.
//
//  - In stock since: store row = the day it was entered, a split row ("Assigned from stock row #N", "… (store #N)")
//    followed back to the row it came from; a store row made by a production entry (excess pieces, job remnant) = that
//    entry's production date; cut piece row = the day it was entered; order + mark rows (cut assigned, for
//    modification, ready) = cutting date of the earliest piece now in that group; uncut RM lots of an order = receipt
//    date of the earliest accepted lot not yet cut.
//  - Production entry: the latest production entry date of the pieces in the row; null for bars, lots and pieces not
//    made by a production entry.
//  - Pieces move on in the order they were cut (first cut = first ready / dispatched); RM lots are cut in receipt order.
import { CUT_OPS } from '@/lib/satya/stock';

export interface DatedQty {
  date: string;
  qty: number;
}

export interface StockDates {
  inStockSince: string | null;
  lastEntryDate: string | null;
}

const NONE: StockDates = { inStockSince: null, lastEntryDate: null };
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const EPS = 1e-6;

/** IST calendar day of a timestamp (row created at). */
export function istDay(t: Date | string | null | undefined): string | null {
  if (!t) return null;
  const ms = (t instanceof Date ? t : new Date(t)).getTime();
  return Number.isFinite(ms) ? new Date(ms + 5.5 * 3600_000).toISOString().slice(0, 10) : null;
}

/** Day of a DATE column (production / receipt date – read as UTC midnight, no shift). */
export function dateDay(d: Date | string | null | undefined): string | null {
  if (!d) return null;
  if (typeof d === 'string') return DAY.test(d.slice(0, 10)) ? d.slice(0, 10) : null;
  return Number.isFinite(d.getTime()) ? d.toISOString().slice(0, 10) : null;
}

export const minDay = (a: string | null, b: string | null) => (!a ? b : !b ? a : a < b ? a : b);
export const maxDay = (a: string | null, b: string | null) => (!a ? b : !b ? a : a > b ? a : b);

/** One chunk per day in date order; a negative day total (a correction) takes back the latest units first. */
export function fifoChunks(entries: DatedQty[]): DatedQty[] {
  const byDay = new Map<string, number>();
  for (const e of entries) if (e.date && Number.isFinite(e.qty) && e.qty !== 0) byDay.set(e.date, (byDay.get(e.date) ?? 0) + e.qty);
  const out: DatedQty[] = [];
  for (const [date, qty] of [...byDay].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (qty > 0) {
      out.push({ date, qty });
      continue;
    }
    let take = -qty;
    while (take > EPS && out.length) {
      const last = out[out.length - 1];
      const t = Math.min(take, last.qty);
      last.qty -= t;
      take -= t;
      if (last.qty <= EPS) out.pop();
    }
  }
  return out;
}

export const totalQty = (chunks: DatedQty[]) => chunks.reduce((a, c) => a + c.qty, 0);

/** Date of the first unit left after `consumed` units have gone (FIFO); null when nothing is left. */
export function dateAfter(chunks: DatedQty[], consumed: number): string | null {
  let cum = 0;
  for (const c of chunks) {
    cum += c.qty;
    if (cum > consumed + EPS) return c.date;
  }
  return null;
}

export interface MarkEntryChunks {
  /** Cutting entries (CUT_OPS together), FIFO. */
  cut: DatedQty[];
  /** Every operation's entries (cutting included), FIFO per operation. */
  ops: DatedQty[][];
}

/** Production entries of one order + mark (operation, production date, pieces) -> FIFO chunks. */
export function markEntryChunks(entries: { op: string; date: string; pcs: number }[]): MarkEntryChunks {
  const byOp = new Map<string, DatedQty[]>();
  for (const e of entries) {
    const op = CUT_OPS.includes(e.op) ? 'CUT' : e.op;
    byOp.set(op, [...(byOp.get(op) ?? []), { date: e.date, qty: e.pcs }]);
  }
  const cut = fifoChunks(byOp.get('CUT') ?? []);
  return { cut, ops: [...byOp.entries()].map(([op, list]) => (op === 'CUT' ? cut : fifoChunks(list))) };
}

/**
 * Pieces `from`..`to` (1-based, in cutting order) of a mark: in stock since = cutting date of piece `from`; production
 * entry = the latest entry of any operation that reached a piece of the range.
 */
export function pieceRangeDates(m: MarkEntryChunks, from: number, to: number): StockDates {
  if (from < 1 || to < from) return NONE;
  let last: string | null = null;
  for (const c of m.ops) {
    const n = totalQty(c);
    if (n < from - EPS) continue;
    last = maxDay(last, dateAfter(c, Math.min(to, n) - 1));
  }
  return { inStockSince: dateAfter(m.cut, from - 1), lastEntryDate: last };
}

export type MarkStockGroup = 'READY' | 'FOR_MODIFICATION' | 'CUT_ASSIGNED';

/**
 * A mark's pieces by stock group (markBuckets, src/lib/satya/stock.ts) in cutting order: ready first – the dispatched
 * ones the earliest of them, so the ready pieces still in stock are the last `readyInStock` – then for modification,
 * then cut assigned (the latest cut).
 */
export function markGroupDates(m: MarkEntryChunks, b: { ready: number; forModification: number; cutAssigned: number }, readyInStock: number): Record<MarkStockGroup, StockDates> {
  const r = Math.max(0, b.ready);
  const f = Math.max(0, b.forModification);
  const c = Math.max(0, b.cutAssigned);
  const inStock = Math.min(r, Math.max(0, readyInStock));
  return {
    READY: pieceRangeDates(m, r - inStock + 1, r),
    FOR_MODIFICATION: pieceRangeDates(m, r + 1, r + f),
    CUT_ASSIGNED: pieceRangeDates(m, r + f + 1, r + f + c),
  };
}

/** Uncut RM lots of an order (accepted lots − cut kg): receipt date of the earliest lot not yet cut. */
export function uncutLotsSince(lots: DatedQty[], cutKg: number): string | null {
  return dateAfter(fifoChunks(lots), Math.max(0, Number(cutKg) || 0));
}

// ------------------------------------------------------------------ store rows (rm_store_stock)

/** The store row a split row came from: "Assigned from stock row #N" (stock assign) / "… (store #N) …" (allocation). */
export function storeParentId(note: string | null | undefined): number | null {
  const m = /^Assigned from stock row #(\d+)/i.exec(note ?? '') ?? /\(store #(\d+)\)/i.exec(note ?? '');
  return m ? Number(m[1]) : null;
}

/** Job no. of a remnant returned on a job booking ("Remnant of job <no>"). */
export function remnantJobNo(note: string | null | undefined): string | null {
  return /^Remnant of job (\S+)/i.exec(note ?? '')?.[1] ?? null;
}

/** A remnant row and its job booking are saved together: the booking saved closest to the row, within this. */
export const REMNANT_MATCH_MS = 10 * 60_000;

/** Production date of the booking that returned a remnant row (same save), null when none is close enough. */
export function remnantBookingDay(rowCreatedAt: Date, bookings: { createdAt: Date; entryDate: string | null }[]): string | null {
  let best: { gap: number; day: string | null } | null = null;
  for (const b of bookings) {
    const gap = Math.abs(b.createdAt.getTime() - rowCreatedAt.getTime());
    if (gap <= REMNANT_MATCH_MS && (!best || gap < best.gap)) best = { gap, day: b.entryDate };
  }
  return best?.day ?? null;
}

export interface StoreRowFacts {
  /** IST day the row was entered. */
  created: string | null;
  /** Row it was split from (storeParentId). */
  parentId: number | null;
  /** Production date of the entry that made the pieces (excess / remnant), when the row was made by one. */
  madeOn: string | null;
}

/**
 * Store row dates: made by a production entry = that production date (in stock since and production entry); a split
 * row = the row it came from (as far back as known); else the day it was entered. Never later than the row's own day.
 */
export function storeRowDates(id: number, rows: Map<number, StoreRowFacts>): StockDates {
  let cur: StoreRowFacts | undefined = rows.get(id);
  if (!cur) return NONE;
  const seen = new Set<number>([id]);
  let earliest: string | null = cur.created;
  while (cur) {
    if (cur.madeOn) return { inStockSince: minDay(earliest, cur.madeOn), lastEntryDate: cur.madeOn };
    const p: number | null = cur.parentId;
    const parent: StoreRowFacts | undefined = p !== null && !seen.has(p) ? rows.get(p) : undefined;
    if (p === null || !parent) break;
    seen.add(p);
    earliest = minDay(earliest, parent.created);
    cur = parent;
  }
  return { inStockSince: earliest, lastEntryDate: null };
}
