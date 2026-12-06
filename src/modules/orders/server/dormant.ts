import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import type { AuthUser } from '@/lib/auth/server';
import { UserError } from '@/lib/actionResult';
import { dormancy, isReviewDecision, latestDate, type ReviewDecision } from '@/lib/orders/dormant';
import { logEdit } from '@/modules/registers/server/parse';
import { cancelOrder } from './mutations';
import { CLIENT_LABEL_SQL, ORDER_STATS, STATUS_SQL } from './query';

// Dormant open orders (Puja 01-12-2026, item 24): open app orders and open past (legacy) orders with no
// production / movement / galvanising / inspection / dispatch for N days, with a bulk decision
// Live / Short-closed / Cancelled. App orders: Short-closed / Cancelled go through cancelOrder (orders.cancel_status).
// Legacy orders (lg_order, read-only): the decision is kept in order_status_reviews and every pending view skips them.

const sql = Prisma.sql;
const d10 = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

export interface DormantRow {
  scope: 'APP' | 'LEGACY';
  id: number;
  po: string;
  client: string | null;
  project: string | null;
  poDate: string | null;
  status: string;
  lastActivity: string | null;
  lastActivityWhat: string | null;
  since: string | null;
  idleDays: number | null;
  balanceMt: number | null;
  review: { decision: ReviewDecision; on: string; reason: string | null; by: string | null } | null;
}

type Review = { scope: string; ref_id: number; decision: string; reason: string | null; decided_by_name: string | null; decided_on: Date };

export async function dormantOrders(days: number): Promise<{ days: number; rows: DormantRow[] }> {
  const n = Number.isInteger(days) && days > 0 && days <= 3650 ? days : 60;
  const today = new Date().toISOString().slice(0, 10);
  const reviews = await prisma.$queryRaw<Review[]>(sql`SELECT DISTINCT ON (scope, ref_id) scope, ref_id, decision, reason, decided_by_name, decided_on
    FROM order_status_reviews ORDER BY scope, ref_id, id DESC`);
  const rev = new Map(reviews.map((r) => [`${r.scope}:${r.ref_id}`, r]));
  const reviewOf = (scope: string, id: number) => {
    const r = rev.get(`${scope}:${id}`);
    return r && isReviewDecision(r.decision) ? { decision: r.decision, on: d10(r.decided_on)!, reason: r.reason, by: r.decided_by_name } : null;
  };

  const app = await prisma.$queryRaw<
    { id: number; po: string; client: string | null; project: string | null; po_date: Date; status: string; quoted_mt: number | null; disp_kg: number | null; lg_disp_kg: number | null; acts: [string, Date | null][] }[]
  >(sql`
    SELECT o.id, o.po_number AS po, ${CLIENT_LABEL_SQL} AS client, nullif(btrim(o.project), '') AS project, o.po_date,
      ${STATUS_SQL} AS status, s.quoted_mt::float AS quoted_mt, s.disp_wt::float AS disp_kg,
      (SELECT sum(coalesce(ld.kg_std, ld.kg_legacy)) FROM lg_v_dispatch ld WHERE ld.eff_order_id = o.id)::float AS lg_disp_kg,
      json_build_array(
        json_build_array('Dispatch', (SELECT max(x.dispatch_date) FROM dispatches x WHERE x.order_id = o.id)),
        json_build_array('Production', (SELECT max(x.entry_date) FROM production_entries x WHERE x.order_id = o.id)),
        json_build_array('Production', (SELECT max(x.entry_date) FROM daily_production_entries x WHERE x.order_id = o.id)),
        json_build_array('Galvanising', (SELECT max(x.challan_date) FROM galv_challans x WHERE x.order_id = o.id)),
        json_build_array('Stage inspection', (SELECT max(x.inspection_date) FROM stage_inspections x WHERE x.order_id = o.id)),
        json_build_array('Inspection', (SELECT max(x.inspection_date) FROM inspections x WHERE x.order_id = o.id)),
        json_build_array('DI', (SELECT max(x.di_date) FROM dispatch_instructions x WHERE x.order_id = o.id)),
        json_build_array('RM receipt', (SELECT max(x.receipt_date) FROM rm_receipts x WHERE x.order_id = o.id)),
        json_build_array('Legacy dispatch', (SELECT max(x.dispatch_date) FROM lg_v_dispatch x WHERE x.eff_order_id = o.id)),
        json_build_array('Legacy movement', (SELECT max(m.move_date) FROM lg_movement_link m JOIN lg_order lo ON lo.id = m.lg_order_id WHERE lo.order_id = o.id))
      ) AS acts
    FROM orders o JOIN "docket-party-name" d ON d.id = o.docket_id ${ORDER_STATS}
    WHERE o.cancel_status IS NULL AND o.order_type = 'PO'`);

  const legacy = await prisma.$queryRaw<
    { id: number; po: string; client: string | null; project: string | null; po_date: Date | null; bal_pcs: number | null; req_kg: number | null; sale_kg: number | null; last_move: Date | null; last_disp: Date | null }[]
  >(sql`
    SELECT lo.id, coalesce(lo.po_no, lo.label) AS po, lo.client, lo.project, lo.po_date,
      st.bal_pcs, st.req_kg, st.sale_kg,
      (SELECT max(m.move_date) FROM lg_movement_link m WHERE m.lg_order_id = lo.id) AS last_move,
      (SELECT max(x.dispatch_date) FROM lg_v_dispatch x WHERE x.eff_lg_order_id = lo.id) AS last_disp
    FROM lg_order lo
    JOIN LATERAL (SELECT sum(greatest(v.bal_to_dispatch_pcs, 0))::float AS bal_pcs, sum(v.req_kg_std)::float AS req_kg, sum(v.sale_kg_std)::float AS sale_kg
      FROM lg_v_order_stage v WHERE v.lg_order_id = lo.id) st ON TRUE
    WHERE lo.order_id IS NULL AND coalesce(st.bal_pcs, 0) > 0`).catch((e) => {
    console.error('[dormant orders] legacy', e);
    return [];
  });

  const CLOSED = new Set(['Closed', 'Billed', 'Dispatched', 'Cancelled', 'Short-closed', 'Superseded', 'Supply history (from Tally)']);
  const rows: DormantRow[] = [];
  for (const o of app) {
    if (CLOSED.has(o.status)) continue;
    const acts = (o.acts ?? []).filter((a) => a[1]).map((a) => ({ what: a[0], d: String(a[1]).slice(0, 10) }));
    const last = acts.sort((a, b) => b.d.localeCompare(a.d))[0] ?? null;
    const review = reviewOf('APP', o.id);
    const res = dormancy({ poDate: d10(o.po_date), lastActivity: last?.d ?? null, lastReview: review }, today, n);
    if (!res.dormant) continue;
    const dispMt = ((o.disp_kg ?? 0) + (o.lg_disp_kg ?? 0)) / 1000;
    rows.push({
      scope: 'APP', id: o.id, po: o.po, client: o.client, project: o.project, poDate: d10(o.po_date), status: o.status,
      lastActivity: last?.d ?? null, lastActivityWhat: last?.what ?? null, since: res.since, idleDays: res.idleDays,
      balanceMt: o.quoted_mt === null ? null : Math.round((o.quoted_mt - dispMt) * 1000) / 1000,
      review,
    });
  }
  for (const o of legacy) {
    const last = latestDate(d10(o.last_move), d10(o.last_disp));
    const review = reviewOf('LEGACY', o.id);
    const res = dormancy({ poDate: d10(o.po_date), lastActivity: last, lastReview: review }, today, n);
    if (!res.dormant) continue;
    rows.push({
      scope: 'LEGACY', id: o.id, po: o.po, client: o.client, project: o.project, poDate: d10(o.po_date), status: `Past order – ${Math.round(o.bal_pcs ?? 0)} pcs to dispatch`,
      lastActivity: last, lastActivityWhat: last ? (last === d10(o.last_disp) ? 'Legacy dispatch' : 'Legacy movement') : null, since: res.since, idleDays: res.idleDays,
      balanceMt: o.req_kg === null ? null : Math.round(((o.req_kg - (o.sale_kg ?? 0)) / 1000) * 1000) / 1000,
      review,
    });
  }
  rows.sort((a, b) => (b.idleDays ?? 0) - (a.idleDays ?? 0));
  return { days: n, rows };
}

/**
 * Bulk decision on dormant orders. LIVE restarts the idle clock; SHORT_CLOSED / CANCELLED close an app order
 * (orders.cancel_status, as on the order page) or mark a legacy order closed (order_status_reviews).
 */
export async function decideDormant(raw: unknown, user: AuthUser) {
  const i = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const decision = i.decision;
  if (!isReviewDecision(decision)) throw new UserError('Choose Live, Short-closed or Cancelled.');
  const reason = String(i.reason ?? '').replace(/\s+/g, ' ').trim().slice(0, 500);
  if (decision !== 'LIVE' && !reason) throw new UserError('Give the reason (client mail, Puja / Samrat confirmation …).');
  const items = (Array.isArray(i.items) ? i.items : []).slice(0, 500) as { scope?: string; id?: unknown }[];
  if (!items.length) throw new UserError('Select the orders.');
  const today = new Date().toISOString().slice(0, 10);
  let done = 0;
  const errors: string[] = [];
  for (const it of items) {
    const scope = it.scope === 'LEGACY' ? 'LEGACY' : 'APP';
    const id = Number(it.id);
    if (!Number.isInteger(id) || id <= 0) continue;
    try {
      if (scope === 'APP' && decision !== 'LIVE') {
        await cancelOrder(id, { reason: decision === 'SHORT_CLOSED' ? 'SHORT_CLOSED' : 'CLIENT_CANCELLED', cancelDate: today, note: `Dormant order review: ${reason}` }, user);
      }
      await prisma.$transaction(async (tx) => {
        if (scope === 'LEGACY' && !(await tx.$queryRaw<{ id: number }[]>(sql`SELECT id FROM lg_order WHERE id = ${id}`)).length) throw new UserError('past order not found');
        if (scope === 'APP' && !(await tx.order.findUnique({ where: { id }, select: { id: true } }))) throw new UserError('order not found');
        const row = await tx.orderStatusReview.create({ data: { scope, refId: id, decision, reason: reason || null, decidedByName: user.name } });
        await logEdit(tx, user, scope === 'APP' ? 'orders' : 'lg_order', id, 'dormant_review', null, `${decision}${reason ? `: ${reason}` : ''} (review ${row.id})`);
      });
      done++;
    } catch (e) {
      errors.push(`${scope === 'APP' ? 'Order' : 'Past order'} ${id}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  if (!done && errors.length) throw new UserError(errors.slice(0, 3).join(' '));
  return { done, errors };
}
