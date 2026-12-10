// Stage-wise priority – one resolution for every list that shows marks (backlog 3.9, Puja 08/09-12-2026: "against the
// offer already submitted to lanarsy the priority will be marked as 1" · "stage wise priority marking will also be reqd").
//
// Priority of a mark at a stage, first one found wins:
//   1. the mark's priority set for THIS stage (mark_stage_priority, stage = CUTTING … DISPATCH)   source MARK_STAGE
//   2. the mark's priority for all stages (stage NULL – e.g. the marks of the first supply offered to the client = P1)  MARK
//   3. the order's priority set by Admin (production_priority High / Normal / Low)              source ORDER
//   4. the order's priority from the delivery forecast (cockpit forecast, src/lib/cockpit/forecast.ts)  FORECAST
// Sorting: mark priority (P1 first, no mark priority after every P-level), then the order priority (High, Normal, Low),
// then the delivery due date, then the list's own order (stable). Pure and client-safe; tests in tests/stagePriority.test.ts.
//
// Used by: daily plan / cutting optimizer (sortOpen), machine plan (sortItems), Stage entry (entryLines, stageCards,
// cut pieces waiting), galvanising OUT pick list, inspection call marks, packing / dispatch lists. Bar nesting stays
// "priority decides which pieces go first, then the left-over of every bar is best-filled across orders" (planBars).

import { markKey, markPriorityBadge, markPriorityEntry, priorityStageKey, stagePriorityLabel, type MarkPriorityMap } from './markPriority';

export type PrioritySource = 'MARK_STAGE' | 'MARK' | 'ORDER' | 'FORECAST' | 'NONE';

/** Order priority of the context: Admin's (MANUAL) or the forecast default (AUTO). */
export interface OrderPriorityLite {
  /** HIGH / NORMAL / LOW. */
  priority: string;
  source?: 'MANUAL' | 'AUTO' | null;
  /** Delivery due YYYY-MM-DD (tie-break when the row has none). */
  due?: string | null;
}

/** What a row tells about itself (field names of most lists; else give `ctx.key`). */
export interface StageRowKey {
  orderId?: number | null;
  markNo?: string | null;
  /** The row's own stage / operation (else ctx.stage). */
  stage?: string | null;
  operation?: string | null;
  /** Mark priority already resolved for the row's stage (used when the context has no mark map). */
  markPriority?: number | null;
  /** Order priority already known for the row (HIGH / NORMAL / LOW or rank 1..3, e.g. a card line's), used when the context has none for the order. */
  orderPriority?: string | number | null;
  /** Delivery due YYYY-MM-DD. */
  due?: string | null;
}

export interface StagePriorityCtx<T = unknown> {
  /** Stage of the list (CUTTING … DISPATCH, any alias); null = whole-mark view (all-stages priority only). */
  stage?: string | null;
  /** Mark priorities (mark_stage_priority), from markPriorityMap(). */
  marks?: MarkPriorityMap | null;
  /** Order priorities by order id, from orderPriorities() (Admin's, else the forecast's). */
  orders?: ReadonlyMap<number, OrderPriorityLite> | null;
  /** Reads a row that does not use the StageRowKey field names. */
  key?: (row: T) => StageRowKey;
}

export interface StagePriority {
  /** P-level at the stage (1 = first), null = none. */
  markPriority: number | null;
  /** Order rank 1 High / 2 Normal / 3 Low, null = unknown. */
  orderRank: number | null;
  due: string | null;
  /** First rule that decided (see the header). */
  source: PrioritySource;
  /** "P1" … , null = no mark priority (no badge). */
  badge: string | null;
  /** Plain words for a tooltip: "P1 – all stages (mark)", "Order High – set by Admin", "Order Normal – from the forecast". */
  why: string;
}

const ORDER_LEVEL: Record<string, number> = { HIGH: 1, NORMAL: 2, LOW: 3 };
const LEVEL_WORD = ['', 'High', 'Normal', 'Low'];

/** Rank of an order priority: HIGH 1, NORMAL 2, LOW 3; a number 1..3 as it is; anything else null. */
export function orderRankOf(p: string | number | null | undefined): number | null {
  if (typeof p === 'number') return Number.isFinite(p) && p > 0 ? p : null;
  const s = String(p ?? '').trim().toUpperCase();
  return ORDER_LEVEL[s] ?? null;
}

const rowKey = <T>(row: T, ctx: StagePriorityCtx<T>): StageRowKey => (ctx.key ? ctx.key(row) : (row as unknown as StageRowKey)) ?? {};

/** Priority of one row at its stage: stage mark priority > mark priority > order priority (Admin) > forecast. */
export function stagePriority<T>(row: T, ctx: StagePriorityCtx<T> = {}): StagePriority {
  const k = rowKey(row, ctx);
  const stage = priorityStageKey(k.stage ?? k.operation ?? ctx.stage ?? null);
  const orderId = k.orderId ?? null;
  const markNo = k.markNo ? markKey(k.markNo) : '';
  // 1 + 2. Mark priority: from the map when the context has one, else what the row carries.
  let markPriority: number | null = null;
  let markSource: 'MARK_STAGE' | 'MARK' | null = null;
  if (ctx.marks && orderId !== null && markNo) {
    const e = markPriorityEntry(ctx.marks, orderId, markNo, stage);
    if (e) {
      markPriority = e.priority;
      markSource = e.stageOnly ? 'MARK_STAGE' : 'MARK';
    }
  } else if (k.markPriority != null && k.markPriority >= 1) {
    markPriority = k.markPriority;
    markSource = 'MARK';
  }
  // 3 + 4. Order priority: Admin's, else the forecast's; else what the row carries.
  const op = orderId !== null ? ctx.orders?.get(orderId) : undefined;
  let orderRank: number | null = null;
  let orderSource: 'ORDER' | 'FORECAST' | null = null;
  if (op && orderRankOf(op.priority) !== null) {
    orderRank = orderRankOf(op.priority);
    orderSource = op.source === 'AUTO' ? 'FORECAST' : 'ORDER';
  } else if (orderRankOf(k.orderPriority) !== null) {
    orderRank = orderRankOf(k.orderPriority);
    orderSource = 'ORDER';
  }
  const due = k.due ?? op?.due ?? null;
  const source: PrioritySource = markSource ?? orderSource ?? 'NONE';
  const orderWords = orderRank !== null ? `Order ${LEVEL_WORD[orderRank] ?? `rank ${orderRank}`} – ${orderSource === 'FORECAST' ? 'from the delivery forecast' : 'set by Admin'}` : null;
  const why =
    markPriority !== null
      ? `P${markPriority} – ${markSource === 'MARK_STAGE' ? `${stagePriorityLabel(stage)} only` : 'all stages'} (mark priority)${orderWords ? `; ${orderWords}` : ''}`
      : (orderWords ?? 'No priority set');
  return { markPriority, orderRank, due, source, badge: markPriorityBadge(markPriority), why };
}

/** Compare two resolved priorities: mark priority (P1 first, none last), order rank (High first, unknown last), due date (none last). */
export function comparePriorityKey(a: Pick<StagePriority, 'markPriority' | 'orderRank' | 'due'>, b: Pick<StagePriority, 'markPriority' | 'orderRank' | 'due'>): number {
  return (
    (a.markPriority ?? Infinity) - (b.markPriority ?? Infinity) ||
    (a.orderRank ?? Infinity) - (b.orderRank ?? Infinity) ||
    (a.due ?? '9999-12-31').localeCompare(b.due ?? '9999-12-31') ||
    0
  );
}

/**
 * Rows of a stage list in priority order (stable: the list's own order is the last tie-breaker). The hook every
 * screen that lists marks calls – Stage entry, galvanising OUT, inspection call, packing, dispatch.
 */
export function sortStageRows<T>(rows: readonly T[], ctx: StagePriorityCtx<T> = {}): T[] {
  return rows
    .map((row, i) => ({ row, i, p: stagePriority(row, ctx) }))
    .sort((a, b) => comparePriorityKey(a.p, b.p) || a.i - b.i)
    .map((x) => x.row);
}

/** The Stage entry "sortRows" hook (backlog 3.4 redesign) – the same function. */
export const sortRows = sortStageRows;

/** As sortStageRows, each row with its resolved priority (for the "P1" badge and its tooltip). */
export function rankStageRows<T>(rows: readonly T[], ctx: StagePriorityCtx<T> = {}): { row: T; priority: StagePriority }[] {
  return rows
    .map((row, i) => ({ row, i, priority: stagePriority(row, ctx) }))
    .sort((a, b) => comparePriorityKey(a.priority, b.priority) || a.i - b.i)
    .map(({ row, priority }) => ({ row, priority }));
}
