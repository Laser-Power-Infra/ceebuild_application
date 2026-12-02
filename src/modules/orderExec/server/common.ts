import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { EXEC_DEFAULTS, type SettingsMap } from '@/lib/orderExec/settings';
import { ORDER_STATS, STATUS_SQL } from '@/modules/orders/server/query';
import { ORDER_METRICS } from '@/modules/overview/server/query';
import { CLOSED_STATUSES } from '@/modules/orders/columns';
import { normaliseClientName } from '@/lib/orders/clientRef';

const sql = Prisma.sql;

export const num = (v: { toNumber(): number } | number | string | null | undefined): number | null =>
  v === null || v === undefined ? null : typeof v === 'number' ? v : typeof v === 'string' ? (Number.isFinite(Number(v)) ? Number(v) : null) : v.toNumber();
export const ymd = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
export const txt = (v: unknown) => (v === null || v === undefined ? '' : String(v).trim());
export const optText = (v: unknown) => txt(v) || null;
export const optDate = (v: unknown): Date | null => {
  const s = txt(v);
  if (!s) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  return new Date(`${s}T00:00:00Z`);
};
export const optNum = (v: unknown): number | null => {
  const s = txt(v);
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
};

/** Today in India (yyyy-mm-dd). */
export const istToday = () => new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);

/** One edit_logs row per changed field. */
export async function logEdit(user: AuthUser | { id: number; name: string; username: string }, table: string, id: number, field: string, oldValue: unknown, newValue: unknown) {
  const s = (v: unknown) => (v === null || v === undefined ? null : typeof v === 'object' ? JSON.stringify(v) : String(v));
  if (s(oldValue) === s(newValue)) return;
  await prisma.editLog.create({ data: { tableName: table, recordId: id, fieldName: field, oldValue: s(oldValue), newValue: s(newValue), ...auditUser(user as AuthUser) } });
}

/** exec_settings as a map (seed defaults when the table is not migrated yet). */
export async function execSettings(): Promise<SettingsMap> {
  try {
    const rows = await prisma.execSetting.findMany();
    return { ...EXEC_DEFAULTS, ...Object.fromEntries(rows.map((r) => [r.key, r.value])) };
  } catch {
    return { ...EXEC_DEFAULTS };
  }
}

/** Party key for credit control: the client master name, upper-case alphanumerics. */
export const partyKeyOf = (name: string | null | undefined) => (normaliseClientName(name) ?? txt(name)).toUpperCase().replace(/[^A-Z0-9]/g, '');

export interface OpenOrderRow {
  id: number;
  po: string;
  client: string | null;
  docketNo: string | null;
  status: string;
  due: string | null;
  poDate: string | null;
  contractValue: number | null;
  orderedKg: number | null;
  cutKg: number | null;
  dispKg: number | null;
}

/** Live orders (not cancelled / closed / dispatched / billed unless `includeDone`). */
export async function openOrders(includeDone = false): Promise<OpenOrderRow[]> {
  const closed = Prisma.join([...CLOSED_STATUSES, ...(includeDone ? [] : ['Dispatched', 'Billed'])]);
  const rows = await prisma.$queryRaw<
    { id: number; po: string; client: string | null; docket_no: string | null; status: string; due: Date | null; po_date: Date | null; value: number | null; ordered_kg: number | null; cut_kg: number | null; disp_kg: number | null }[]
  >(sql`
    SELECT x.* FROM (
      SELECT o.id, o.po_number AS po, coalesce(nullif(o.client, ''), d.party_name) AS client, coalesce(d.docket_no_qtn_no, o.docket_no) AS docket_no,
        ${STATUS_SQL} AS status, o.delivery_due AS due, o.po_date,
        coalesce(o.basic_value, o.contract_value)::float AS value,
        m.ordered_kg::float AS ordered_kg, m.cut_kg::float AS cut_kg, s.disp_wt::float AS disp_kg
      FROM orders o JOIN "docket-party-name" d ON d.id = o.docket_id ${ORDER_STATS} ${ORDER_METRICS}
      WHERE o.cancel_status IS NULL AND o.order_type = 'PO'
    ) x WHERE x.status NOT IN (${closed})
    ORDER BY x.due NULLS LAST, x.id`);
  return rows.map((r) => ({
    id: r.id,
    po: r.po,
    client: r.client,
    docketNo: r.docket_no,
    status: r.status,
    due: ymd(r.due),
    poDate: ymd(r.po_date),
    contractValue: r.value,
    orderedKg: r.ordered_kg,
    cutKg: r.cut_kg,
    dispKg: r.disp_kg,
  }));
}
