import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { canMoveIndent, indentAge, INDENT_STATUSES, OPEN_INDENT, storesIndentNo } from '@/lib/tmpl/rules';

/**
 * FAC-03 stores indent register ("Pending indents" tile): an indent per stores item (raised from the reorder
 * list or by hand) RAISED -> ORDERED -> RECEIVED (or CANCELLED). Received qty comes from the stores PURCHASE
 * inward moves of the item after the indent was raised. Soft delete (cancel), every change in edit_logs.
 */

const todayIst = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));

export interface StoresIndentView {
  id: number;
  indentNo: string;
  itemId: number;
  item: string;
  uom: string | null;
  qty: number;
  receivedQty: number;
  status: string;
  reason: string | null;
  requiredBy: string | null;
  vendorName: string | null;
  poRef: string | null;
  raisedBy: string | null;
  raisedAt: string;
  days: number;
  overdue: boolean;
  lastRate: number | null;
}

export async function storesIndents(filter: { open?: boolean } = {}): Promise<StoresIndentView[]> {
  const rows = await prisma.storesIndent.findMany({ where: { deletedAt: null, ...(filter.open ? { status: { in: OPEN_INDENT } } : {}) }, orderBy: { id: 'desc' }, take: 300 });
  const items = await prisma.storeItem.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.itemId))] } }, select: { id: true, name: true, uom: true, lastRate: true } });
  const im = new Map(items.map((i) => [i.id, i]));
  // Received = PURCHASE / fasteners inward of the item since the indent was raised (open indents only; closed keep their figure).
  const open = rows.filter((r) => OPEN_INDENT.includes(r.status as never));
  const moves = open.length ? await prisma.storeMove.findMany({ where: { deletedAt: null, direction: 'IN', kind: { in: ['PURCHASE', 'FASTENER_INWARD'] }, itemId: { in: open.map((r) => r.itemId) } }, select: { itemId: true, qty: true, createdAt: true } }) : [];
  const today = todayIst();
  return rows.map((r) => {
    const it = im.get(r.itemId);
    const isOpen = OPEN_INDENT.includes(r.status as never);
    const got = isOpen ? moves.filter((m) => m.itemId === r.itemId && m.createdAt >= r.raisedAt).reduce((t, m) => t + Number(m.qty), 0) : Number(r.receivedQty);
    const age = indentAge(r.raisedAt.toISOString(), r.requiredBy?.toISOString().slice(0, 10) ?? null, today);
    return {
      id: r.id,
      indentNo: r.indentNo,
      itemId: r.itemId,
      item: it?.name ?? `#${r.itemId}`,
      uom: r.uom ?? it?.uom ?? null,
      qty: Number(r.qty),
      receivedQty: Math.round(got * 1000) / 1000,
      status: r.status,
      reason: r.reason,
      requiredBy: r.requiredBy?.toISOString().slice(0, 10) ?? null,
      vendorName: r.vendorName,
      poRef: r.poRef,
      raisedBy: r.raisedByName,
      raisedAt: r.raisedAt.toISOString().slice(0, 10),
      days: age.days,
      overdue: isOpen && age.overdue,
      lastRate: num(it?.lastRate),
    };
  });
}

/** Open indent qty per item (reorder list netting). */
export async function openIndentQtyByItem(): Promise<Map<number, number>> {
  const g = await prisma.storesIndent.groupBy({ by: ['itemId'], where: { deletedAt: null, status: { in: OPEN_INDENT } }, _sum: { qty: true } });
  return new Map(g.map((x) => [x.itemId, Number(x._sum.qty ?? 0)]));
}

async function nextNo(date: string): Promise<string> {
  const prefix = storesIndentNo(date, 0).slice(0, -3);
  const n = await prisma.storesIndent.count({ where: { indentNo: { startsWith: prefix } } });
  return storesIndentNo(date, n + 1);
}

export async function raiseStoresIndent(input: Record<string, unknown>, user: AuthUser) {
  const itemId = Number(input.itemId);
  const it = Number.isInteger(itemId) && itemId > 0 ? await prisma.storeItem.findUnique({ where: { id: itemId } }) : null;
  if (!it) throw new UserError('Pick the stores item.');
  const qty = Number(input.qty);
  if (!Number.isFinite(qty) || qty <= 0 || qty > 1e7) throw new UserError('Qty must be more than 0.');
  const open = await prisma.storesIndent.findFirst({ where: { itemId, deletedAt: null, status: { in: OPEN_INDENT } } });
  if (open && input.allowSecond !== 'on') throw new UserError(`${it.name} already has an open indent ${open.indentNo} (${open.status}). Tick "another indent" to raise a second one.`);
  const req = String(input.requiredBy ?? '').trim();
  if (req && !/^\d{4}-\d{2}-\d{2}$/.test(req)) throw new UserError('Required by: give a date.');
  for (let attempt = 0; attempt < 3; attempt++) {
    const indentNo = await nextNo(todayIst());
    try {
      const row = await prisma.storesIndent.create({
        data: { indentNo, itemId, qty, uom: it.uom, reason: String(input.reason ?? '').trim().slice(0, 300) || 'Below min stock', requiredBy: req ? new Date(`${req}T00:00:00Z`) : null, raisedByName: user.name, updatedByName: user.name },
      });
      await prisma.editLog.create({ data: { tableName: 'stores_indents', recordId: row.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ indentNo, item: it.name, qty, requiredBy: req || null }), ...auditUser(user) } });
      return row.indentNo;
    } catch (e) {
      if ((e as { code?: string }).code !== 'P2002') throw e;
    }
  }
  throw new UserError('Could not number the indent – try again.');
}

export async function moveStoresIndent(id: number, input: Record<string, unknown>, user: AuthUser) {
  const r = await prisma.storesIndent.findUnique({ where: { id } });
  if (!r || r.deletedAt) throw new UserError('Indent not found.');
  const to = String(input.status ?? '');
  if (!(INDENT_STATUSES as readonly string[]).includes(to)) throw new UserError('Unknown status.');
  if (!canMoveIndent(r.status, to)) throw new UserError(`An indent ${r.status} cannot move to ${to}.`);
  const remarks = String(input.remarks ?? '').trim().slice(0, 300) || null;
  if (to === 'CANCELLED' && !remarks) throw new UserError('Give the reason for cancelling.');
  let receivedQty = Number(r.receivedQty);
  if (to === 'RECEIVED') {
    const v = (await storesIndents()).find((x) => x.id === id);
    const typed = Number(input.receivedQty);
    receivedQty = Number.isFinite(typed) && typed > 0 ? typed : (v?.receivedQty ?? 0);
  }
  const data = {
    status: to,
    remarks: remarks ?? r.remarks,
    vendorName: String(input.vendorName ?? '').trim().slice(0, 120) || r.vendorName,
    poRef: String(input.poRef ?? '').trim().slice(0, 60) || r.poRef,
    receivedQty,
    orderedAt: to === 'ORDERED' ? new Date() : r.orderedAt,
    closedAt: to === 'RECEIVED' || to === 'CANCELLED' ? new Date() : null,
    updatedByName: user.name,
  };
  await prisma.$transaction(async (tx) => {
    await tx.storesIndent.update({ where: { id }, data });
    await tx.editLog.create({ data: { tableName: 'stores_indents', recordId: id, fieldName: 'status', oldValue: r.status, newValue: `${to}${remarks ? `: ${remarks}` : ''}${to === 'RECEIVED' ? ` (received ${receivedQty})` : ''}`, ...auditUser(user) } });
  });
  return `${r.indentNo} → ${to}.`;
}
