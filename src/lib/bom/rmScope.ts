// Orders whose raw material is ordered or available (Puja 10-12-2026: "Update BOM … against all orders where raw
// material has been ordered or is available in stock"). One definition, used by the Maintenance job BOM_UPDATE_1012
// and the part-drawings work of the same day – keep it exactly as written here.
//
// In scope = a LIVE order (not cancelled / superseded / short-closed / supply history, and not Closed by its derived
// stage) with at least one of:
//  (a) RM ordered:  INDENT_ISSUED  – an ISSUED indent with lines (DRAFT / LEGACY / CANCELLED indents do not count);
//                   PO_PLACED      – an indent line (indent not LEGACY / CANCELLED) with a PO no. (order_ref), or marked
//                                    ordered to a supplier / local purchase by a person (not the routing / split rule);
//  (b) RM received: RM_ALLOCATED   – an active rm_lot_allocations row of the order (bars or kg > 0, lot not rejected);
//  (c) stock:       STOCK_ALLOCATED     – stock_allocations PENDING / APPROVED from free bars / offcuts (rm_store_stock);
//                   CUT_PIECE_ALLOCATED – stock_allocations PENDING / APPROVED from cut-piece stock (cut_piece_stock);
//                   STORE_RESERVED      – an active rm_store_stock row (qty > 0) reserved for one of the order's indents
//                                         (reserved_indent_no = rm_indents.indent_no, indent not CANCELLED).
// Pure (no DB): the facts come from RM_SCOPE_FACTS_SQL; the server loader is src/modules/orders/server/rmScope.ts.
// Tests: tests/bomUpdate1012.test.ts.
import { CLOSED_STATUSES } from '@/modules/orders/columns';
import { RULE_ORDERED_BY } from '@/lib/rm/stockToIndents';

export type RmScopeReason = 'INDENT_ISSUED' | 'PO_PLACED' | 'RM_ALLOCATED' | 'STOCK_ALLOCATED' | 'CUT_PIECE_ALLOCATED' | 'STORE_RESERVED';
export const RM_SCOPE_REASONS: readonly RmScopeReason[] = ['INDENT_ISSUED', 'PO_PLACED', 'RM_ALLOCATED', 'STOCK_ALLOCATED', 'CUT_PIECE_ALLOCATED', 'STORE_RESERVED'];

export const RM_SCOPE_REASON_LABEL: Record<RmScopeReason, string> = {
  INDENT_ISSUED: 'RM ordered – indent issued',
  PO_PLACED: 'RM ordered – PO placed on the indent',
  RM_ALLOCATED: 'RM received and allocated to the order',
  STOCK_ALLOCATED: 'Stock bars / offcuts allocated (pending / approved)',
  CUT_PIECE_ALLOCATED: 'Cut pieces from stock allocated (pending / approved)',
  STORE_RESERVED: 'Store stock reserved for the order\'s indent',
};

/** cancel_status values in use (any cancel status takes an order out of scope, as everywhere: cancel_status IS NULL = live). */
export const NOT_LIVE_CANCEL_STATUSES: readonly string[] = ['CANCELLED', 'SUPERSEDED', 'SHORT_CLOSED', 'CLOSED', 'SUPPLY_HISTORY'];

export interface RmScopeFact {
  orderId: number;
  reason: RmScopeReason;
  /** Business reference shown in the report (indent nos., PO nos., bars / kg, approved / pending). */
  detail: string | null;
}

export interface RmScopeOrderIn {
  id: number;
  poNumber: string;
  cancelStatus: string | null;
  /** Derived order stage (orders STATUS_SQL: 'Closed', 'Cancelled', …); null = not computed. */
  stage: string | null;
}

export type RmScopeOrder<O extends RmScopeOrderIn = RmScopeOrderIn> = O & { reasons: RmScopeFact[] };

/** Live = no cancel status (NOT_LIVE_CANCEL_STATUSES or any other) and a stage outside the closed ones (CLOSED_STATUSES). */
export function isLiveForRmScope(o: { cancelStatus: string | null; stage: string | null }): boolean {
  if (String(o.cancelStatus ?? '').trim()) return false;
  return !(o.stage && CLOSED_STATUSES.includes(o.stage));
}

/**
 * The scope: live orders with at least one fact, each with its reasons in RM_SCOPE_REASONS order (several facts of one
 * reason are kept). notLive = orders with facts left out (cancelled / closed …), for the report.
 */
export function rmScope<O extends RmScopeOrderIn>(orders: O[], facts: RmScopeFact[]): { inScope: RmScopeOrder<O>[]; notLive: RmScopeOrder<O>[] } {
  const by = new Map<number, RmScopeFact[]>();
  for (const f of facts) {
    if (!RM_SCOPE_REASONS.includes(f.reason)) continue;
    (by.get(f.orderId) ?? by.set(f.orderId, []).get(f.orderId)!).push(f);
  }
  const rank = (r: RmScopeReason) => RM_SCOPE_REASONS.indexOf(r);
  const inScope: RmScopeOrder<O>[] = [];
  const notLive: RmScopeOrder<O>[] = [];
  for (const o of orders) {
    const fs = by.get(o.id);
    if (!fs?.length) continue;
    const row = { ...o, reasons: [...fs].sort((a, b) => rank(a.reason) - rank(b.reason)) };
    (isLiveForRmScope(o) ? inScope : notLive).push(row);
  }
  return { inScope, notLive };
}

/** "RM ordered – indent issued (IND-5-1); RM received and allocated … (40 bar(s) / 1250 kg)". */
export function rmScopeWhy(reasons: RmScopeFact[]): string {
  return reasons.map((r) => `${RM_SCOPE_REASON_LABEL[r.reason]}${r.detail ? ` (${r.detail})` : ''}`).join('; ');
}

const lit = (s: string) => `'${s.replace(/'/g, "''")}'`;

/** One SELECT per reason (order_id, reason, detail) and the tables it needs (a part whose table is missing is left out). */
export const RM_SCOPE_SQL: Record<RmScopeReason, { tables: string[]; sql: string }> = {
  INDENT_ISSUED: {
    tables: ['rm_indents', 'rm_indent_lines'],
    sql: `SELECT i.order_id, 'INDENT_ISSUED'::text AS reason, string_agg(DISTINCT i.indent_no, ', ') AS detail
      FROM rm_indents i
      WHERE i.status = 'ISSUED' AND EXISTS (SELECT 1 FROM rm_indent_lines l WHERE l.indent_id = i.id)
      GROUP BY i.order_id`,
  },
  PO_PLACED: {
    tables: ['rm_indents', 'rm_indent_lines'],
    sql: `SELECT i.order_id, 'PO_PLACED'::text AS reason,
        string_agg(DISTINCT coalesce('PO ' || nullif(btrim(l.order_ref), ''), coalesce(l.ordered_to_name, l.ordered_to_kind) || ' (marked ordered)'), ', ') AS detail
      FROM rm_indent_lines l JOIN rm_indents i ON i.id = l.indent_id
      WHERE i.status NOT IN ('LEGACY', 'CANCELLED')
        AND (nullif(btrim(l.order_ref), '') IS NOT NULL
          OR (l.ordered_to_kind IN ('SUPPLIER', 'LOCAL_PURCHASE') AND nullif(btrim(l.ordered_by_name), '') IS NOT NULL
              AND l.ordered_by_name NOT IN (${RULE_ORDERED_BY.map(lit).join(', ')})))
      GROUP BY i.order_id`,
  },
  RM_ALLOCATED: {
    tables: ['rm_lot_allocations', 'rm_receipt_lots'],
    sql: `SELECT a.order_id, 'RM_ALLOCATED'::text AS reason, sum(a.bars)::int || ' bar(s) / ' || round(sum(a.kg))::text || ' kg' AS detail
      FROM rm_lot_allocations a JOIN rm_receipt_lots t ON t.id = a.lot_id
      WHERE a.active AND a.order_id IS NOT NULL AND (a.bars > 0 OR a.kg > 0) AND coalesce(t.decision, '') <> 'REJECTED'
      GROUP BY a.order_id`,
  },
  STOCK_ALLOCATED: {
    tables: ['stock_allocations'],
    sql: `SELECT s.order_id, 'STOCK_ALLOCATED'::text AS reason,
        sum((s.status = 'APPROVED')::int) || ' approved, ' || sum((s.status = 'PENDING')::int) || ' pending – ' || sum(s.bars) || ' bar(s)' AS detail
      FROM stock_allocations s
      WHERE s.status IN ('PENDING', 'APPROVED') AND s.source_kind <> 'CUT_PIECE'
      GROUP BY s.order_id`,
  },
  CUT_PIECE_ALLOCATED: {
    tables: ['stock_allocations'],
    sql: `SELECT s.order_id, 'CUT_PIECE_ALLOCATED'::text AS reason,
        sum((s.status = 'APPROVED')::int) || ' approved, ' || sum((s.status = 'PENDING')::int) || ' pending – ' || sum(s.pcs) || ' pc(s)' AS detail
      FROM stock_allocations s
      WHERE s.status IN ('PENDING', 'APPROVED') AND s.source_kind = 'CUT_PIECE'
      GROUP BY s.order_id`,
  },
  STORE_RESERVED: {
    tables: ['rm_store_stock', 'rm_indents'],
    sql: `SELECT i.order_id, 'STORE_RESERVED'::text AS reason, string_agg(DISTINCT st.reserved_indent_no, ', ') || ' – ' || sum(st.qty) || ' bar(s)' AS detail
      FROM rm_store_stock st JOIN rm_indents i ON i.indent_no = st.reserved_indent_no
      WHERE st.active AND st.qty > 0 AND nullif(btrim(st.reserved_indent_no), '') IS NOT NULL AND i.status <> 'CANCELLED'
      GROUP BY i.order_id`,
  },
};

/** The facts query (UNION ALL of the parts whose tables exist); null when none can run. */
export function rmScopeFactsSql(existingTables?: Iterable<string>): string | null {
  const have = existingTables ? new Set(existingTables) : null;
  const parts = RM_SCOPE_REASONS.map((r) => RM_SCOPE_SQL[r]).filter((p) => !have || p.tables.every((t) => have.has(t)));
  return parts.length ? parts.map((p) => `(${p.sql})`).join('\nUNION ALL\n') : null;
}

/** Every fact (all tables present). */
export const RM_SCOPE_FACTS_SQL = rmScopeFactsSql()!;

/** Tables the facts query reads. */
export const RM_SCOPE_TABLES: readonly string[] = [...new Set(RM_SCOPE_REASONS.flatMap((r) => RM_SCOPE_SQL[r].tables))];
