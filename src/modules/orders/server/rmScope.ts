// Loader for the RM scope (src/lib/bom/rmScope.ts): orders whose raw material is ordered or available (Puja 10-12-2026).
// Facts from RM_SCOPE_FACTS_SQL (parts whose table is missing are left out and named), the order stage from the Orders
// page's STATUS_SQL, then the pure rmScope(). Read only.
import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { RM_SCOPE_SQL, RM_SCOPE_REASONS, RM_SCOPE_TABLES, rmScope, rmScopeFactsSql, type RmScopeFact, type RmScopeOrder, type RmScopeOrderIn, type RmScopeReason } from '@/lib/bom/rmScope';
import { ORDER_STATS, STATUS_SQL } from './query';

export interface RmScopeOrderRow extends RmScopeOrderIn {
  client: string | null;
  state: string | null;
  docketNo: string | null;
}

export interface RmScopeLoad {
  inScope: RmScopeOrder<RmScopeOrderRow>[];
  notLive: RmScopeOrder<RmScopeOrderRow>[];
  /** Reasons not checked because their table is not on the server (migration not applied). */
  notChecked: RmScopeReason[];
}

/** opts.orderIds: only those orders (the automatic part drawings run one order at a time); empty = every order. */
export async function loadRmScope(opts: { orderIds?: number[] } = {}): Promise<RmScopeLoad> {
  const present = new Set(
    (await prisma.$queryRawUnsafe<{ n: string }[]>(`SELECT relname AS n FROM pg_class WHERE relkind = 'r' AND relname = ANY($1::text[])`, [...RM_SCOPE_TABLES])).map((r) => r.n),
  );
  const notChecked = RM_SCOPE_REASONS.filter((r) => !RM_SCOPE_SQL[r].tables.every((t) => present.has(t)));
  const q = rmScopeFactsSql(present);
  const raw = q ? await prisma.$queryRawUnsafe<{ order_id: number; reason: RmScopeReason; detail: string | null }[]>(q) : [];
  const only = opts.orderIds?.length ? new Set(opts.orderIds) : null;
  const facts: RmScopeFact[] = raw.filter((r) => r.order_id !== null && (!only || only.has(Number(r.order_id)))).map((r) => ({ orderId: Number(r.order_id), reason: r.reason, detail: r.detail }));
  const ids = [...new Set(facts.map((f) => f.orderId))];
  const orders = ids.length
    ? await prisma.$queryRaw<{ id: number; po_number: string; client: string | null; state: string | null; docket_no: string | null; cancel_status: string | null; stage: string | null }[]>(Prisma.sql`
        SELECT o.id, o.po_number, o.client, o.state, o.docket_no, o.cancel_status, ${STATUS_SQL} AS stage
        FROM orders o ${ORDER_STATS}
        WHERE o.id = ANY(${ids}::int[])
        ORDER BY o.id`)
    : [];
  const rows: RmScopeOrderRow[] = orders.map((o) => ({ id: o.id, poNumber: o.po_number, client: o.client, state: o.state, docketNo: o.docket_no, cancelStatus: o.cancel_status, stage: o.stage }));
  return { ...rmScope(rows, facts), notChecked };
}
