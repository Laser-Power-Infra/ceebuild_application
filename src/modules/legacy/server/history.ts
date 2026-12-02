import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { UserError } from '@/lib/actionResult';
import { fetchFacet, fetchPage, plain, type TableSpec } from '@/lib/serverTable';
import type { TablePage, TableQuery } from '@/components/data-table/types';
import { histView, JW_OPENING_STATUSES, type HistView } from '../historyViews';

const sql = Prisma.sql;
type HistRow = Record<string, string | number | null>;

/** TableSpec for a history view; with `orderId` only that app order's rows (order page). */
function spec(v: HistView, orderId?: number): TableSpec {
  const fields: TableSpec['fields'] = { _id: { text: sql`''`, kind: 'text', searchable: false } };
  for (const c of v.cols) fields[c.key] = { text: Prisma.raw(c.expr), raw: c.raw ? Prisma.raw(c.raw) : undefined, kind: c.kind, searchable: c.kind === 'text' };
  const idExpr = v.key === 'jwOpening' ? 'x.id::text' : 'row_number() OVER ()::text';
  fields._id = { text: Prisma.raw(idExpr), kind: 'text', searchable: false };
  return {
    from: Prisma.raw(v.from),
    fields,
    fallbackOrder: Prisma.raw(v.order),
    scope: orderId && v.orderScope ? Prisma.raw(v.orderScope.replace('$order', String(Math.trunc(orderId)))) : undefined,
  };
}

function view(key: string) {
  const v = histView(key);
  if (!v) throw new UserError('Unknown legacy history view.');
  return v;
}

export async function listHistory(key: string, query: TableQuery): Promise<TablePage<HistRow>> {
  const orderId = Number(query.extra?.orderId) || undefined;
  const { rows, agg } = await fetchPage<HistRow, { total: number }>(spec(view(key), orderId), query, sql`count(*)::int AS total`);
  return { rows: plain(rows), total: agg.total };
}

export const listHistoryFacet = (key: string, field: string, query: TableQuery) => fetchFacet(spec(view(key), Number(query.extra?.orderId) || undefined), field, query);

/** Admin: physical confirmation of a provisional opening balance line (status / remarks). Logged. */
export async function updateOpeningBalance(id: number, field: string, value: string, user: AuthUser) {
  if (field !== 'status' && field !== 'remarks') throw new UserError('Only status and remarks can be changed.');
  const v = value.trim();
  if (field === 'status' && !(JW_OPENING_STATUSES as readonly string[]).includes(v)) throw new UserError('Status must be PROVISIONAL, CONFIRMED or DIFFERS.');
  return prisma.$transaction(async (tx) => {
    const [row] = await tx.$queryRaw<{ id: number; status: string; remarks: string | null }[]>(sql`SELECT id, status, remarks FROM lg_jw_opening_balance WHERE id = ${id}`);
    if (!row) throw new UserError('Opening balance line not found.');
    if (field === 'status' && v !== 'PROVISIONAL' && !(row.remarks ?? '').trim()) throw new UserError('Give remarks first (who checked, what was found).');
    if (field === 'status')
      await tx.$executeRaw`UPDATE lg_jw_opening_balance SET status = ${v}, confirmed_by = ${v === 'PROVISIONAL' ? null : user.name}, confirmed_at = ${v === 'PROVISIONAL' ? null : new Date()}, updated_at = now() WHERE id = ${id}`;
    else await tx.$executeRaw`UPDATE lg_jw_opening_balance SET remarks = ${v.slice(0, 1000) || null}, updated_at = now() WHERE id = ${id}`;
    await tx.editLog.create({ data: { tableName: 'lg_jw_opening_balance', recordId: id, fieldName: field, oldValue: field === 'status' ? row.status : row.remarks, newValue: v, ...auditUser(user) } });
    return { id };
  });
}

/** Legacy history counts for one app order (order page header). */
export async function orderHistoryCounts(orderId: number) {
  const [r] = await prisma.$queryRaw<{ orders: number; dispatch: number; dispatch_mt: number | null; lines: number; cards: number; ob: number }[]>(sql`
    SELECT (SELECT count(*)::int FROM lg_order WHERE order_id = ${orderId}) AS orders,
      (SELECT count(*)::int FROM lg_v_dispatch WHERE eff_order_id = ${orderId}) AS dispatch,
      (SELECT round(sum(kg_legacy) / 1000, 3)::float FROM lg_v_dispatch WHERE eff_order_id = ${orderId}) AS dispatch_mt,
      (SELECT count(*)::int FROM lg_planning_line pl JOIN lg_order o ON o.id = pl.lg_order_id WHERE o.order_id = ${orderId}
         AND NOT EXISTS (SELECT 1 FROM lg_row_flags f WHERE f.lg_row_id = pl.lg_row_id AND f.duplicate_of IS NOT NULL)) AS lines,
      (SELECT count(*)::int FROM lg_job_card j JOIN lg_planning_line pl ON pl.lg_row_id = j.planning_lg_row_id JOIN lg_order o ON o.id = pl.lg_order_id WHERE o.order_id = ${orderId}) AS cards,
      (SELECT count(*)::int FROM lg_jw_opening_balance b JOIN lg_order o ON o.id = b.lg_order_id WHERE o.order_id = ${orderId} AND lg_row_active(b.lg_row_id)) AS ob`);
  return r;
}

/** Summary for the Legacy data screen (history KPIs). */
export async function historySummary() {
  const [r] = await prisma.$queryRaw<Record<string, number>[]>(sql`
    SELECT (SELECT count(*)::int FROM lg_order) AS orders,
      (SELECT count(*)::int FROM lg_order WHERE order_id IS NOT NULL) AS linked,
      (SELECT count(*)::int FROM lg_dispatch) AS dispatch,
      (SELECT count(*)::int FROM lg_v_dispatch WHERE eff_status = 'PO_TO_BE_UPDATED') AS po_to_update,
      (SELECT count(*)::int FROM lg_v_dispatch WHERE eff_status = 'PO_CONFIRMED') AS po_confirmed,
      (SELECT count(*)::int FROM lg_jw_opening_balance WHERE status = 'PROVISIONAL' AND lg_row_active(lg_row_id)) AS ob_provisional`).catch(() => [{}]);
  return r ?? {};
}
