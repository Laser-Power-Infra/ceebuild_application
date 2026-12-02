import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import type { AuthUser } from '@/lib/auth/server';
import { UserError } from '@/lib/actionResult';
import { poKey, resolveConfirm, type ConfirmRequest } from '@/lib/legacy/poConfirm';
import { logEdit } from '@/modules/registers/server/parse';

// Legacy dispatches with status PO_TO_BE_UPDATED (Puja 01-12-2026, item 25): confirm the suggested
// (planning) PO or type the customer PO, line by line or in bulk. Stored in lg_dispatch_po_confirm,
// lg_row / lg_dispatch are never updated. Views read lg_v_dispatch.

const sql = Prisma.sql;

export interface PoGroup {
  customer: string;
  suggestedPo: string | null;
  /** The suggested PO matches a past (legacy) order / an app order. */
  suggestedOrder: string | null;
  lines: number;
  mt: number;
  firstDate: string | null;
  lastDate: string | null;
  confirmed: number;
  confirmedPos: string | null;
  lgRowIds: string[];
}
export interface PoLine {
  lgRowId: string;
  date: string | null;
  challan: string | null;
  customer: string;
  suggestedPo: string | null;
  mark: string | null;
  pcs: number | null;
  kg: number | null;
  confirmedPo: string | null;
  confirmSource: string | null;
  confirmedBy: string | null;
}

const PO_KEY_SQL = (e: Prisma.Sql) => sql`upper(regexp_replace(coalesce(${e}, ''), '\\s+', '', 'g'))`;

/** Lines still "PO to be updated" (and those confirmed here), grouped by customer + suggested PO. */
export async function poGroups(filter: { show?: string; q?: string }): Promise<{ groups: PoGroup[]; totals: { lines: number; mt: number; confirmed: number; confirmedMt: number } }> {
  const show = filter.show === 'confirmed' ? 'confirmed' : filter.show === 'all' ? 'all' : 'pending';
  const q = String(filter.q ?? '').trim();
  const rows = await prisma.$queryRaw<
    { customer: string; suggested_po: string | null; suggested_order: string | null; lines: number; mt: number; first_date: Date | null; last_date: Date | null; confirmed: number; confirmed_pos: string | null; ids: string[] }[]
  >(sql`
    SELECT coalesce(pm.name, x.customer_raw, '(no customer)') AS customer, x.suggested_po,
      (SELECT coalesce(o.label, o.po_no) FROM lg_order o WHERE o.po_key = ${PO_KEY_SQL(sql`x.suggested_po`)} LIMIT 1) AS suggested_order,
      count(*)::int AS lines, round(coalesce(sum(x.kg_legacy), 0) / 1000, 3)::float AS mt,
      min(x.dispatch_date) AS first_date, max(x.dispatch_date) AS last_date,
      count(x.confirmed_po)::int AS confirmed,
      string_agg(DISTINCT x.confirmed_po, ', ') AS confirmed_pos,
      array_agg(x.lg_row_id::text ORDER BY x.dispatch_date, x.lg_row_id) AS ids
    FROM lg_v_dispatch x LEFT JOIN party_master pm ON pm.id = x.customer_party_id
    WHERE x.status = 'PO_TO_BE_UPDATED' AND lg_row_active(x.lg_row_id)
      ${show === 'pending' ? sql`AND x.confirmed_po IS NULL` : show === 'confirmed' ? sql`AND x.confirmed_po IS NOT NULL` : sql``}
      ${q ? sql`AND (coalesce(pm.name, x.customer_raw) ILIKE ${'%' + q + '%'} OR x.suggested_po ILIKE ${'%' + q + '%'} OR x.confirmed_po ILIKE ${'%' + q + '%'} OR x.challan_no ILIKE ${'%' + q + '%'})` : sql``}
    GROUP BY 1, 2
    ORDER BY mt DESC`);
  const [t] = await prisma.$queryRaw<{ lines: number; mt: number; confirmed: number; confirmed_mt: number }[]>(sql`
    SELECT count(*)::int AS lines, round(coalesce(sum(kg_legacy), 0) / 1000, 3)::float AS mt,
      count(confirmed_po)::int AS confirmed, round(coalesce(sum(kg_legacy) FILTER (WHERE confirmed_po IS NOT NULL), 0) / 1000, 3)::float AS confirmed_mt
    FROM lg_v_dispatch WHERE status = 'PO_TO_BE_UPDATED' AND lg_row_active(lg_row_id)`);
  return {
    groups: rows.map((r) => ({
      customer: r.customer,
      suggestedPo: r.suggested_po,
      suggestedOrder: r.suggested_order,
      lines: r.lines,
      mt: r.mt,
      firstDate: r.first_date?.toISOString().slice(0, 10) ?? null,
      lastDate: r.last_date?.toISOString().slice(0, 10) ?? null,
      confirmed: r.confirmed,
      confirmedPos: r.confirmed_pos,
      lgRowIds: r.ids,
    })),
    totals: { lines: t?.lines ?? 0, mt: t?.mt ?? 0, confirmed: t?.confirmed ?? 0, confirmedMt: t?.confirmed_mt ?? 0 },
  };
}

/** The lines of one group (customer + suggested PO). */
export async function poGroupLines(ids: string[]): Promise<PoLine[]> {
  const list = ids.filter((i) => /^\d+$/.test(i)).slice(0, 2000).map((i) => BigInt(i));
  if (!list.length) return [];
  const rows = await prisma.$queryRaw<
    { id: string; d: Date | null; challan: string | null; customer: string; suggested_po: string | null; mark: string | null; pcs: number | null; kg: number | null; confirmed_po: string | null; confirm_source: string | null; confirmed_by_name: string | null }[]
  >(sql`SELECT x.lg_row_id::text AS id, x.dispatch_date AS d, x.challan_no AS challan, coalesce(pm.name, x.customer_raw, '') AS customer, x.suggested_po,
      i.mark_no AS mark, x.pcs::float AS pcs, x.kg_legacy::float AS kg, x.confirmed_po, x.confirm_source, x.confirmed_by_name
    FROM lg_v_dispatch x LEFT JOIN party_master pm ON pm.id = x.customer_party_id LEFT JOIN item_master i ON i.id = x.item_id
    WHERE x.lg_row_id IN (${Prisma.join(list)}) ORDER BY x.dispatch_date, x.challan_no, x.lg_row_id`);
  return rows.map((r) => ({
    lgRowId: r.id,
    date: r.d?.toISOString().slice(0, 10) ?? null,
    challan: r.challan,
    customer: r.customer,
    suggestedPo: r.suggested_po,
    mark: r.mark,
    pcs: r.pcs,
    kg: r.kg,
    confirmedPo: r.confirmed_po,
    confirmSource: r.confirm_source,
    confirmedBy: r.confirmed_by_name,
  }));
}

/**
 * Confirm (or re-confirm) the PO of each line: SUGGESTED = the planning PO shown, ENTERED = typed.
 * The PO is matched to the past order (lg_order.po_key) and the app order (PO no.) when they exist.
 */
export async function confirmPos(raw: unknown, user: AuthUser) {
  const items = (Array.isArray(raw) ? raw : []).slice(0, 2500) as ConfirmRequest[];
  if (!items.length) throw new UserError('Select the lines to confirm.');
  const ids = items.map((i) => String(i.lgRowId)).filter((i) => /^\d+$/.test(i));
  const lines = await prisma.$queryRaw<{ id: string; status: string; suggested_po: string | null; confirmed_po: string | null }[]>(
    sql`SELECT lg_row_id::text AS id, status, suggested_po, confirmed_po FROM lg_v_dispatch WHERE lg_row_id IN (${Prisma.join(ids.map((i) => BigInt(i)))})`,
  );
  const byId = new Map(lines.map((l) => [l.id, l]));
  const errors: string[] = [];
  const todo: { id: string; po: string; source: 'SUGGESTED' | 'ENTERED'; old: string | null }[] = [];
  for (const it of items) {
    const line = byId.get(String(it.lgRowId));
    if (!line) {
      errors.push(`Line ${it.lgRowId}: not a legacy dispatch line.`);
      continue;
    }
    const mode = it.mode === 'ENTERED' ? 'ENTERED' : 'SUGGESTED';
    const r = resolveConfirm({ ...it, mode }, { status: line.status, suggestedPo: line.suggested_po });
    if ('error' in r) errors.push(`Line ${it.lgRowId}: ${r.error}`);
    else todo.push({ id: line.id, po: r.po, source: mode, old: line.confirmed_po });
  }
  if (!todo.length) throw new UserError(errors.slice(0, 5).join(' ') || 'Nothing to confirm.');
  const keys = [...new Set(todo.map((t) => poKey(t.po)))];
  const [lgOrders, appOrders] = await Promise.all([
    prisma.$queryRaw<{ id: number; po_key: string; order_id: number | null }[]>(sql`SELECT id, po_key, order_id FROM lg_order WHERE po_key IN (${Prisma.join(keys)})`),
    prisma.$queryRaw<{ id: number; k: string }[]>(sql`SELECT id, ${PO_KEY_SQL(sql`po_number`)} AS k FROM orders WHERE ${PO_KEY_SQL(sql`po_number`)} IN (${Prisma.join(keys)})`),
  ]);
  const lgBy = new Map(lgOrders.map((o) => [o.po_key, o]));
  const appBy = new Map(appOrders.map((o) => [o.k, o.id]));
  let saved = 0;
  await prisma.$transaction(
    async (tx) => {
      for (const t of todo) {
        const k = poKey(t.po);
        const lg = lgBy.get(k) ?? null;
        const orderId = appBy.get(k) ?? lg?.order_id ?? null;
        await tx.lgDispatchPoConfirm.upsert({
          where: { lgRowId: BigInt(t.id) },
          create: { lgRowId: BigInt(t.id), poNo: t.po, source: t.source, lgOrderId: lg?.id ?? null, orderId, confirmedByName: user.name },
          update: { poNo: t.po, source: t.source, lgOrderId: lg?.id ?? null, orderId, confirmedByName: user.name, confirmedAt: new Date() },
        });
        if (t.old !== t.po) await logEdit(tx, user, 'lg_dispatch_po_confirm', Number(t.id), 'po_no', t.old, `${t.po} (${t.source === 'SUGGESTED' ? 'suggested PO confirmed' : 'entered'})`);
        saved++;
      }
    },
    { timeout: 120_000 },
  );
  return { saved, errors: errors.slice(0, 50), skipped: errors.length };
}

/** Undo confirmations (the lines go back to "PO to be updated"). */
export async function undoPoConfirm(raw: unknown, user: AuthUser) {
  const ids = (Array.isArray(raw) ? raw : []).map(String).filter((i) => /^\d+$/.test(i)).slice(0, 2500);
  if (!ids.length) throw new UserError('Select the lines.');
  return prisma.$transaction(async (tx) => {
    const rows = await tx.lgDispatchPoConfirm.findMany({ where: { lgRowId: { in: ids.map((i) => BigInt(i)) } } });
    for (const r of rows) await logEdit(tx, user, 'lg_dispatch_po_confirm', Number(r.lgRowId), 'po_no', r.poNo, null);
    await tx.lgDispatchPoConfirm.deleteMany({ where: { lgRowId: { in: rows.map((r) => r.lgRowId) } } });
    return { removed: rows.length };
  });
}
