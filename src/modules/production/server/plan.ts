import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { computeMachinePlan, type MarkPo, type PlanMark } from '@/lib/planning/machines';
import { getPlanSettings } from '@/modules/settings/server';
import { cuttableByMark } from '@/modules/rm/server/cuttable';
import type { OrderMachinePlan, PlanBasis, ShopPlan, ShopPlanOrder } from '../columns';
import { loadBoms, loadPlanMachines, loadProduced, loadSavedRoutings, planMarks } from './data';
import { CLIENT_LABEL_SQL } from '@/modules/orders/server/query';

const sql = Prisma.sql;

/** PO, project ref. and state of orders (machine load groups marks by PO). */
async function poInfo(ids: number[]): Promise<Map<number, MarkPo>> {
  if (!ids.length) return new Map();
  const rows = await prisma.order.findMany({ where: { id: { in: ids } }, select: { id: true, poNumber: true, project: true, state: true, docket: { select: { state: true, deliveryState: true } } } });
  return new Map(rows.map((o) => [o.id, { orderId: o.id, poNumber: o.poNumber, projectRef: o.project, state: o.state ?? o.docket.deliveryState ?? o.docket.state ?? null }]));
}

/** Machine load, days and bottleneck for one order on the chosen basis. */
export async function orderMachinePlan(orderId: number, basis: PlanBasis): Promise<OrderMachinePlan> {
  const [boms, saved, machines, settings] = await Promise.all([
    loadBoms([orderId]),
    loadSavedRoutings([orderId]),
    loadPlanMachines(),
    getPlanSettings(),
  ]);
  const bom = boms.get(orderId);
  const base = { basis, workDaysPerWeek: settings.workDaysPerWeek };
  if (!bom || bom.marks.length === 0) {
    return { ...base, hasBom: false, bomStatus: bom?.status ?? null, note: 'Upload the BOM first: the plan is built from its marks.', plan: computeMachinePlan([], machines) };
  }
  let note: string | null = bom.status === 'CORRECT' ? null : 'BOM is not marked correct yet; the plan may change.';
  let marks: PlanMark[];
  if (basis === 'CUTTABLE') {
    const cuttable = await cuttableByMark(orderId);
    if (!cuttable) {
      return {
        ...base,
        hasBom: true,
        bomStatus: bom.status,
        note: 'No cutting plan yet: record the RM received and run the re-plan (RM Receipt (lengths) & Cutting Plan tab) to plan on cuttable pieces.',
        plan: computeMachinePlan([], machines, settings.workDaysPerWeek),
      };
    }
    marks = planMarks(bom, saved.get(orderId), undefined, (m) => Math.min(m.qty, cuttable.get(m.markNo) ?? 0));
  } else if (basis === 'REMAINING') {
    const produced = await loadProduced([orderId]);
    marks = planMarks(bom, saved.get(orderId), produced.get(orderId));
  } else {
    marks = planMarks(bom, saved.get(orderId));
  }
  // Every mark carries its PO and the pieces done per operation (done / pending filter).
  const [po, produced] = await Promise.all([poInfo([orderId]), basis === 'REMAINING' ? Promise.resolve(null) : loadProduced([orderId])]);
  marks = marks.map((m) => ({ ...m, po: po.get(orderId), done: produced?.get(orderId)?.get(m.markNo) ?? m.produced }));
  const plan = computeMachinePlan(marks, machines, settings.workDaysPerWeek);
  if (plan.operations.length === 0 && !note) note = basis === 'REMAINING' ? 'Nothing left to produce.' : 'No operations: every mark has an empty routing.';
  return { ...base, hasBom: true, bomStatus: bom.status, note, plan };
}

/** Orders with a BOM that are not fully dispatched (dispatched weight below BOM weight). */
export async function openOrderIds(): Promise<{ id: number; poNumber: string; client: string | null }[]> {
  return prisma.$queryRaw(sql`
    SELECT o.id, o.po_number AS "poNumber", ${CLIENT_LABEL_SQL} AS client
    FROM orders o JOIN "docket-party-name" d ON d.id = o.docket_id
    LEFT JOIN LATERAL (SELECT sum(p.total_wt_kg) AS wt FROM bom_pieces p
      WHERE p.upload_id = (SELECT max(u.id) FROM bom_uploads u WHERE u.order_id = o.id) AND NOT p.scope_removed AND NOT p.client_supply) b ON TRUE
    LEFT JOIN LATERAL (SELECT sum(x.wt_kg) AS wt FROM dispatches x WHERE x.order_id = o.id) x ON TRUE
    WHERE coalesce(b.wt, 0) > 0 AND coalesce(x.wt, 0) < b.wt
    ORDER BY o.po_date ASC, o.id ASC`);
}

/** Remaining-work plan per order (same machines for each, as if the order had the shop to itself). */
async function remainingPlans(orderIds: number[]) {
  const [boms, saved, produced, machines, settings] = await Promise.all([
    loadBoms(orderIds),
    loadSavedRoutings(orderIds),
    loadProduced(orderIds),
    loadPlanMachines(),
    getPlanSettings(),
  ]);
  const perOrder = new Map<number, PlanMark[]>();
  for (const id of orderIds) {
    const bom = boms.get(id);
    if (bom && bom.marks.length) perOrder.set(id, planMarks(bom, saved.get(id), produced.get(id)));
  }
  return { perOrder, machines, workDaysPerWeek: settings.workDaysPerWeek };
}

/** Shop load across all open orders (remaining work) plus each order's own bottleneck. */
export async function shopMachinePlan(): Promise<ShopPlan> {
  const open = await openOrderIds();
  const { perOrder, machines, workDaysPerWeek } = await remainingPlans(open.map((o) => o.id));
  const orders: ShopPlanOrder[] = [];
  const all: PlanMark[] = [];
  const po = await poInfo(open.map((o) => o.id));
  for (const o of open) {
    const marks = perOrder.get(o.id);
    if (!marks) continue;
    const p = computeMachinePlan(marks, machines, workDaysPerWeek);
    const remaining = p.operations.reduce((max, op) => Math.max(max, op.pieces), 0);
    // Factory screen only (Production plan › Next 5 days): no client sent / shown – the UI shows the works order no. (rule 241).
    orders.push({ orderId: o.id, poNumber: o.poNumber, client: null, remainingPieces: remaining, bottleneck: p.bottleneck?.operation ?? null, days: p.totalDays });
    // Each mark carries its PO (the breakdown groups marks by PO, with project ref. and state).
    all.push(...marks.map((m) => ({ ...m, po: po.get(o.id) })));
  }
  return { workDaysPerWeek, plan: computeMachinePlan(all, machines, workDaysPerWeek), orders };
}

export { remainingPlans };
