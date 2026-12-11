import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { REWORK_COST_HEADS, REWORK_KINDS, reworkCostByOrder, type ReworkKind } from '@/lib/stores/trace';
import { audit, optInt, optNum, reqDate, reqNum, reqStr, str, ymd } from '@/modules/stores/server/common';
import { maskOrderRefs, worksOrderNo } from '@/lib/orders/worksOrder';

// Rework tab (Puja 01-12-2026, spec 7B): reassign · modify, internal NCR, client return; the rework cost is
// booked to the order (poProgress reads rework_item_costs next to the rework orders' costs).
// Client returns keep their own rework ORDER (src/modules/rework/server/service.ts); a CLIENT_RETURN item links to it.

export async function reworkTab(kind: ReworkKind | 'ALL', money: boolean) {
  const items = await prisma.reworkItem.findMany({ where: { deletedAt: null, ...(kind !== 'ALL' ? { kind } : {}) }, orderBy: { id: 'desc' }, take: 200, include: { costs: { where: { deletedAt: null }, orderBy: { costDate: 'asc' } } } });
  // Rule 241 (Puja 11-12-2026): Factory › Rework names orders by their works order no. (WO-29), never the client PO;
  // a rework order no. "RW-<parent PO>-n" is shown as "RW-WO-<parent>-n".
  const om = { get: (id: number) => worksOrderNo(id) };
  // Reason column (UI template SAT-06): NCR defect / client return reason / reassignment target.
  const [ncrs, returns] = await Promise.all([
    prisma.qaNcr.findMany({ where: { id: { in: items.map((i) => i.ncrId).filter((x): x is number => !!x) } }, select: { id: true, ncrNo: true, defect: true } }),
    prisma.reworkOrder.findMany({ where: { id: { in: items.map((i) => i.reworkOrderId).filter((x): x is number => !!x) } }, select: { id: true, reworkNo: true, reason: true, parentOrderId: true, parentOrder: { select: { poNumber: true } } } }),
  ]);
  const nm = new Map(ncrs.map((n) => [n.id, `${n.ncrNo}: ${n.defect}`]));
  const rm = new Map(returns.map((r) => [r.id, `${maskOrderRefs(r.reworkNo, { poNumber: r.parentOrder.poNumber }, r.parentOrderId)}: ${r.reason ?? ''}`.trim()]));
  const reasonOf = (i: (typeof items)[number]) =>
    (i.ncrId ? nm.get(i.ncrId) : null) ?? (i.reworkOrderId ? rm.get(i.reworkOrderId) : null) ?? (i.toOrderId ? `Reassign to ${om.get(i.toOrderId)}` : null);
  const byOrder = reworkCostByOrder(items.flatMap((i) => i.costs.map((c) => ({ orderId: i.orderId, amount: Number(c.amount) }))));
  return {
    items: items.map((i) => ({
      ...i,
      order: om.get(i.orderId),
      toOrder: i.toOrderId ? om.get(i.toOrderId) : null,
      reason: reasonOf(i),
      weightKg: i.weightKg === null ? null : Number(i.weightKg),
      costs: money ? i.costs.map((c) => ({ id: c.id, head: c.head, date: ymd(c.costDate), amount: Number(c.amount), note: c.note })) : [],
      total: money ? i.costs.reduce((t, c) => t + Number(c.amount), 0) : null,
    })),
    byOrder: money ? [...byOrder.entries()].map(([orderId, amount]) => ({ orderId, order: om.get(orderId), amount })) : [],
  };
}

export async function ncrsForRework() {
  return prisma.qaNcr.findMany({ where: { status: { not: 'VOID' }, disposition: 'REWORK' }, orderBy: { id: 'desc' }, take: 100, select: { id: true, ncrNo: true, orderId: true, markNo: true, defect: true, status: true } });
}
/** Client-return rework orders for Factory › Rework (rule 241): parent = WO no., rework no. with the PO masked. */
export async function clientReturns() {
  const rows = await prisma.reworkOrder.findMany({ orderBy: { id: 'desc' }, take: 100, select: { id: true, reworkNo: true, reason: true, status: true, totalWtKg: true, orderId: true, parentOrderId: true, parentOrder: { select: { poNumber: true } } } });
  return rows.map(({ parentOrder, ...r }) => ({ ...r, reworkNo: maskOrderRefs(r.reworkNo, { poNumber: parentOrder.poNumber }, r.parentOrderId), parent: worksOrderNo(r.parentOrderId) }));
}
export async function orderChoices() {
  return prisma.order.findMany({ select: { id: true, poNumber: true }, orderBy: { id: 'desc' }, take: 300 });
}

export async function addReworkItem(input: Record<string, unknown>, user: AuthUser) {
  const kind = String(input.kind) as ReworkKind;
  if (!REWORK_KINDS.includes(kind)) throw new UserError('Pick the rework type.');
  let orderId = optInt(input.orderId, 'Order', 1);
  const ncrId = optInt(input.ncrId, 'NCR', 1);
  const reworkOrderId = optInt(input.reworkOrderId, 'Rework order', 1);
  if (kind === 'INTERNAL_NCR' && ncrId) {
    const n = await prisma.qaNcr.findUnique({ where: { id: ncrId }, select: { orderId: true, markNo: true } });
    if (!n) throw new UserError('NCR not found.');
    orderId = orderId ?? n.orderId;
  }
  if (kind === 'CLIENT_RETURN' && reworkOrderId) {
    const r = await prisma.reworkOrder.findUnique({ where: { id: reworkOrderId }, select: { parentOrderId: true } });
    if (!r) throw new UserError('Rework order not found.');
    orderId = r.parentOrderId; // cost goes to the parent order
  }
  if (!orderId) throw new UserError('Pick the order that bears the rework cost.');
  const toOrderId = kind === 'REASSIGN_MODIFY' ? optInt(input.toOrderId, 'Reassign to order', 1) : null;
  const n = await prisma.reworkItem.count();
  const row = await prisma.reworkItem.create({
    data: {
      itemNo: `RWK-${String(n + 1).padStart(4, '0')}`,
      kind,
      orderId,
      toOrderId,
      ncrId,
      reworkOrderId,
      markNo: str(input.markNo, 40)?.toUpperCase() ?? null,
      pieces: optInt(input.pieces, 'Pieces', 0, 1e6),
      weightKg: optNum(input.weightKg, 'Weight kg', 0, 1e7),
      description: reqStr(input.description, 'What is to be done', 1000),
      createdByName: user.name,
    },
  });
  await audit(prisma, user, 'rework_items', row.id, 'ALL_FIELDS', 'NONE (New Record)', { ...input, orderId });
}

/** Status change. A reassignment needs Puja (Admin) to approve before it is IN_PROGRESS / DONE. */
export async function setReworkStatus(id: number, status: string, user: AuthUser) {
  if (!['OPEN', 'IN_PROGRESS', 'DONE', 'CANCELLED'].includes(status)) throw new UserError('Unknown status.');
  const it = await prisma.reworkItem.findUnique({ where: { id } });
  if (!it) throw new UserError('Item not found.');
  if (it.kind === 'REASSIGN_MODIFY' && it.toOrderId && !it.approvedByName && ['IN_PROGRESS', 'DONE'].includes(status)) throw new UserError('A reassignment to another order needs Puja’s approval first.');
  await prisma.reworkItem.update({ where: { id }, data: { status, updatedAt: new Date() } });
  await audit(prisma, user, 'rework_items', id, 'status', it.status, status);
}
export async function approveRework(id: number, user: AuthUser) {
  await prisma.reworkItem.update({ where: { id }, data: { approvedByName: user.name, updatedAt: new Date() } });
  await audit(prisma, user, 'rework_items', id, 'approved_by_name', null, user.name);
}
export async function deleteReworkItem(id: number, user: AuthUser) {
  await prisma.reworkItem.update({ where: { id }, data: { deletedAt: new Date() } });
  await audit(prisma, user, 'rework_items', id, 'deleted_at', null, new Date().toISOString());
}

export async function addReworkItemCost(itemId: number, input: Record<string, unknown>, user: AuthUser) {
  const head = String(input.head);
  if (!(REWORK_COST_HEADS as readonly string[]).includes(head)) throw new UserError('Pick the cost head.');
  const row = await prisma.reworkItemCost.create({ data: { itemId, head, costDate: reqDate(input.date, 'Date'), amount: reqNum(input.amount, 'Amount (Rs)', 0, 1e9), note: str(input.note, 300), createdByName: user.name } });
  await audit(prisma, user, 'rework_item_costs', row.id, 'ALL_FIELDS', 'NONE (New Record)', input);
}
export async function deleteReworkItemCost(id: number, user: AuthUser) {
  await prisma.reworkItemCost.update({ where: { id }, data: { deletedAt: new Date() } });
  await audit(prisma, user, 'rework_item_costs', id, 'deleted_at', null, new Date().toISOString());
}
