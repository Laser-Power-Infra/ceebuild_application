import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';

// Per-order action plan (user 05-12-2026): action, owner, target date, status, link to the record. Standard actions
// are created for every open order (idempotent, from its PO date / due date); Puja adds or edits the rest. Overdue
// actions show in the cockpit "Actions to be taken / Follow-ups" and on the action plan page.
// Table order_actions (migration 20261205180000) – guarded raw SQL until applied.

export interface OrderAction { id: number; orderId: number; poNumber: string; code: string | null; action: string; owner: string | null; targetDate: string | null; status: string; link: string | null; remarks: string | null; overdue: boolean }

const STANDARD: { code: string; action: string; owner: string; days: number; link: (o: number) => string }[] = [
  { code: 'BOM_VALIDATION', action: 'BOM validated', owner: 'Tanmay', days: 3, link: (o) => `/orders/${o}?tab=bom` },
  { code: 'QAP', action: 'QAP sent and approved', owner: 'Arpan', days: 7, link: (o) => `/orders/${o}?tab=inspplan` },
  { code: 'DRAWINGS', action: 'Drawings sent for approval / approved', owner: 'Arpan', days: 7, link: (o) => `/orders/${o}?tab=documents` },
  { code: 'INDENT', action: 'RM indent issued', owner: 'Tanmay', days: 5, link: (o) => `/orders/${o}?tab=indent` },
  { code: 'INSPECTION_CALL', action: 'Inspection call raised', owner: 'Arpan', days: -10, link: (o) => `/orders/${o}?tab=inspection` },
  { code: 'DISPATCH_PLAN', action: 'Dispatch plan (DI, vehicles)', owner: 'Office', days: -3, link: (o) => `/orders/${o}?tab=dispatch` },
];

const ymd = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
const add = (d: Date, n: number) => new Date(d.getTime() + n * 86_400_000);

/** Create the standard actions missing on open orders (target: start + n days; negative = before the due date). */
export async function ensureStandardActions(): Promise<number> {
  const orders = await prisma.order.findMany({ where: { cancelStatus: null }, select: { id: true, createdAt: true, deliveryDue: true } });
  // Speed 24-12-2026: one multi-row INSERT … ON CONFLICT DO NOTHING per 1000 rows instead of one INSERT per order × action (same rows, same order).
  const values: Prisma.Sql[] = [];
  for (const o of orders) {
    for (const s of STANDARD) {
      const base = s.days < 0 ? (o.deliveryDue ?? add(o.createdAt, 60)) : o.createdAt;
      const target = add(base, s.days);
      values.push(Prisma.sql`(${o.id}, ${s.code}, ${s.action}, ${s.owner}, ${ymd(target)}::date, ${s.link(o.id)}, 'system')`);
    }
  }
  let n = 0;
  for (let i = 0; i < values.length; i += 1000) {
    n += await prisma.$executeRaw(Prisma.sql`INSERT INTO order_actions (order_id, code, action, owner, target_date, link, created_by)
      VALUES ${Prisma.join(values.slice(i, i + 1000))} ON CONFLICT DO NOTHING`);
  }
  return n;
}

export async function listOrderActions(orderId: number | null): Promise<{ rows: OrderAction[]; setUp: boolean }> {
  try {
    await ensureStandardActions();
    const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
    const r = await prisma.$queryRaw<{ id: number; order_id: number; po_number: string; code: string | null; action: string; owner: string | null; target_date: Date | null; status: string; link: string | null; remarks: string | null }[]>(Prisma.sql`
      SELECT a.id, a.order_id, o.po_number, a.code, a.action, a.owner, a.target_date, a.status, a.link, a.remarks FROM order_actions a JOIN orders o ON o.id = a.order_id
      WHERE o.cancel_status IS NULL ${orderId ? Prisma.sql`AND a.order_id = ${orderId}` : Prisma.empty} ORDER BY a.target_date NULLS LAST, a.id`);
    return { setUp: true, rows: r.map((x) => ({ id: x.id, orderId: x.order_id, poNumber: x.po_number, code: x.code, action: x.action, owner: x.owner, targetDate: ymd(x.target_date), status: x.status, link: x.link, remarks: x.remarks, overdue: x.status === 'OPEN' && !!x.target_date && ymd(x.target_date)! < today })) };
  } catch {
    return { rows: [], setUp: false };
  }
}

export async function saveOrderAction(i: Record<string, unknown>, user: AuthUser): Promise<string> {
  const id = Number(i.id) || 0;
  const status = ['OPEN', 'DONE', 'DROPPED'].includes(String(i.status)) ? String(i.status) : 'OPEN';
  const target = /^\d{4}-\d{2}-\d{2}$/.test(String(i.targetDate ?? '')) ? String(i.targetDate) : null;
  const action = String(i.action ?? '').trim().slice(0, 300);
  const owner = String(i.owner ?? '').trim().slice(0, 80) || null;
  const link = String(i.link ?? '').trim().slice(0, 300) || null;
  const remarks = String(i.remarks ?? '').trim().slice(0, 500) || null;
  try {
    if (id) {
      await prisma.$executeRaw(Prisma.sql`UPDATE order_actions SET status = ${status}, target_date = ${target}::date, owner = coalesce(${owner}, owner), remarks = ${remarks}, link = coalesce(${link}, link), action = coalesce(nullif(${action}, ''), action), updated_by = ${user.name}, updated_at = now() WHERE id = ${id}`);
    } else {
      const orderId = Number(i.orderId) || 0;
      if (!orderId || !action) throw new UserError('Order and action are needed.');
      await prisma.$executeRaw(Prisma.sql`INSERT INTO order_actions (order_id, action, owner, target_date, status, link, remarks, created_by) VALUES (${orderId}, ${action}, ${owner}, ${target}::date, ${status}, ${link}, ${remarks}, ${user.name})`);
    }
  } catch (e) {
    if (e instanceof UserError) throw e;
    throw new UserError('Action plans are not set up on the server yet (migration 20261205180000_order_actions).');
  }
  await prisma.editLog.create({ data: { tableName: 'order_actions', recordId: id, fieldName: id ? 'status / target' : 'ALL_FIELDS', oldValue: null, newValue: JSON.stringify({ action, owner, target, status }), ...auditUser(user) } });
  return id ? 'Action updated.' : 'Action added.';
}
