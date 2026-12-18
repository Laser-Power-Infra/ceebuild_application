import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { poNoKey } from '@/lib/orders/poNumber';
import { freshPoPlan, splitPoNos, type AwaitedRevision, type CounterOffer, type FreshPoInput, type RevisionStatus } from '@/lib/orders/awaitedRevision';
import { convertProvisionalLines, flagEntriesForAdmin } from './poAwaited';

// Revision awaited – fresh PO / MC (Puja 08-12-2026): see src/lib/orders/awaitedRevision.ts. Raw SQL – the table comes with
// migration 20261213110000_order_awaited_revision and is not in the generated client.

export const AWAITED_REVISION_MIGRATION = '20261213110000_order_awaited_revision';

async function ready(): Promise<boolean> {
  const r = await prisma.$queryRaw<{ t: string | null }[]>`SELECT to_regclass('public.order_awaited_revisions')::text AS t`.catch(() => [{ t: null }]);
  return !!r[0]?.t;
}

interface Row {
  id: number;
  order_id: number;
  description: string;
  qty: string;
  unit: string;
  rate: string;
  basis: string;
  counter_offers: unknown;
  status: string;
  note: string | null;
  fresh_po_no: string | null;
  fresh_po_date: Date | null;
  fresh_mc_no: string | null;
  applied_rate: string | null;
  applied_by_name: string | null;
  applied_at: Date | null;
  created_by_name: string | null;
  created_at: Date;
}

const ymd = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

function toRev(r: Row): AwaitedRevision {
  return {
    id: Number(r.id),
    orderId: Number(r.order_id),
    description: r.description,
    qty: Number(r.qty),
    unit: r.unit,
    rate: Number(r.rate),
    basis: r.basis,
    counterOffers: Array.isArray(r.counter_offers) ? (r.counter_offers as CounterOffer[]) : [],
    status: r.status as RevisionStatus,
    note: r.note,
    freshPoNo: r.fresh_po_no,
    freshPoDate: ymd(r.fresh_po_date),
    freshMcNo: r.fresh_mc_no,
    appliedRate: r.applied_rate == null ? null : Number(r.applied_rate),
    appliedByName: r.applied_by_name,
    appliedAt: r.applied_at ? r.applied_at.toISOString() : null,
    createdByName: r.created_by_name,
    createdAt: r.created_at.toISOString(),
  };
}

/** Revisions of an order (awaited first); null = migration not applied. */
export async function listAwaitedRevisions(orderId: number): Promise<AwaitedRevision[] | null> {
  if (!(await ready())) return null;
  const rows = await prisma.$queryRaw<Row[]>`SELECT * FROM order_awaited_revisions WHERE order_id = ${orderId} ORDER BY (status = 'AWAITED') DESC, id DESC`;
  return rows.map(toRev);
}

/**
 * Fresh PO received: edits the existing order (never a new one). Same PO no. = amendment no. / date on the order; another
 * PO no. = alias of the order (refused when that PO no. is already another order or alias). The revised line is added to
 * the PO lines, the order remark notes it, the revision is closed APPLIED; every change in edit_logs.
 */
export async function applyFreshPo(id: number, input: FreshPoInput, user: AuthUser): Promise<string> {
  if (!(await ready())) throw new UserError(`Apply migration ${AWAITED_REVISION_MIGRATION} first (set up by the app on its next start).`);
  const [row] = await prisma.$queryRaw<Row[]>`SELECT * FROM order_awaited_revisions WHERE id = ${id}`;
  if (!row) throw new UserError('Revision not found.');
  const rev = toRev(row);
  const order = await prisma.order.findUnique({ where: { id: rev.orderId }, select: { id: true, poNumber: true, remarks: true, amendmentNo: true, amendmentDate: true } });
  if (!order) throw new UserError('Order not found.');
  let plan;
  try {
    plan = freshPoPlan(order.poNumber, rev, input);
  } catch (e) {
    throw new UserError((e as Error).message);
  }
  if (plan.aliasKey) {
    // Never two orders for one PO no.: the fresh PO no. must not already be an order or another order's alias.
    const others = await prisma.order.findMany({ where: { id: { not: order.id } }, select: { id: true, poNumber: true } });
    const clash = others.find((o) => poNoKey(o.poNumber) === plan.aliasKey);
    if (clash) throw new UserError(`PO ${plan.poNo} is already booked as order ${clash.poNumber} – use the PO check (revised / replacement PO) instead.`);
    const alias = await prisma.$queryRaw<{ order_id: number }[]>`SELECT order_id FROM order_ref_aliases WHERE alias_key = ${plan.aliasKey}`.catch(() => []);
    if (alias[0] && Number(alias[0].order_id) !== order.id) throw new UserError(`PO ${plan.poNo} is already saved on another order (alias).`);
  }
  if (plan.extraPos.length) {
    // Same rule for every further PO no. of the split supply (Puja 18-12-2026): never an order or another order's alias.
    const others = await prisma.order.findMany({ where: { id: { not: order.id } }, select: { poNumber: true } });
    for (const x of plan.extraPos) {
      const clash = others.find((o) => poNoKey(o.poNumber) === x.key);
      if (clash) throw new UserError(`PO ${x.poNo} is already booked as order ${clash.poNumber} – leave it out here.`);
      const alias = await prisma.$queryRaw<{ order_id: number }[]>`SELECT order_id FROM order_ref_aliases WHERE alias_key = ${x.key}`.catch(() => []);
      if (alias[0] && Number(alias[0].order_id) !== order.id) throw new UserError(`PO ${x.poNo} is already saved on another order (alias).`);
    }
  }
  const note = `Fresh PO applied ${new Date().toISOString().slice(0, 10)}: ${plan.summary}.`;
  // Rule 244: a fresh MC no. with the fresh PO is a new MC – the order's MCs before it (indent + production order released).
  const mcRel = plan.mcNo ? await import('./mcRelease') : null;
  const mcBefore = mcRel ? await mcRel.mcSnapshot(order.id) : null;
  let conv: { converted: number; oldPo: string } | null = null;
  await prisma.$transaction(async (tx) => {
    // Backlog 3.10 (Puja 08-12-2026): on a PO-awaited order the provisional lines BECOME the PO lines (same ids,
    // entries kept) and the fresh PO no. replaces the placeholder – never a second line for the same supply.
    conv = await convertProvisionalLines(tx, order.id, plan, user);
    if (!conv) {
      const last = await tx.orderPoLine.aggregate({ where: { orderId: order.id }, _max: { lineNo: true } });
      await tx.orderPoLine.create({
        data: { orderId: order.id, lineNo: (last._max.lineNo ?? 0) + 1, description: plan.poLine.description, unit: plan.poLine.unit, qty: plan.poLine.qty, unitRate: plan.poLine.unitRate, lineValue: plan.poLine.lineValue },
      });
    }
    const data: { remarks: string; amendmentNo?: string; amendmentDate?: Date } = { remarks: [order.remarks, note].filter(Boolean).join(' | ').slice(0, 5000) };
    if (plan.samePo) {
      data.amendmentNo = plan.mcNo ? `${plan.poNo} / MC ${plan.mcNo}` : plan.poNo;
      data.amendmentDate = new Date(`${plan.poDate}T00:00:00Z`);
    }
    await tx.order.update({ where: { id: order.id }, data });
    if (plan.aliasKey && !conv) {
      await tx.$executeRaw`INSERT INTO order_ref_aliases (order_id, alias, alias_key, source, set_by_name) VALUES (${order.id}, ${plan.poNo}, ${plan.aliasKey}, 'FRESH_PO', ${user.name}) ON CONFLICT (alias_key) DO NOTHING`;
    }
    for (const x of plan.extraPos) {
      await tx.$executeRaw`INSERT INTO order_ref_aliases (order_id, alias, alias_key, source, set_by_name) VALUES (${order.id}, ${x.poNo}, ${x.key}, 'FRESH_PO', ${user.name}) ON CONFLICT (alias_key) DO NOTHING`;
      await tx.editLog.create({ data: { tableName: 'order_ref_aliases', recordId: order.id, fieldName: 'alias', oldValue: null, newValue: `${x.poNo} -> order ${plan.poNo} (fresh PO, same supply)`, ...auditUser(user) } });
    }
    await tx.$executeRaw`UPDATE order_awaited_revisions SET status = 'APPLIED', fresh_po_no = ${plan.poNo}, fresh_po_date = ${new Date(`${plan.poDate}T00:00:00Z`)}, fresh_mc_no = ${plan.mcNo}, applied_rate = ${plan.rate}, applied_by_name = ${user.name}, applied_at = now() WHERE id = ${id} AND status = 'AWAITED'`;
    await tx.editLog.create({
      data: { tableName: 'order_awaited_revisions', recordId: id, fieldName: 'apply_fresh_po', oldValue: `AWAITED ${rev.qty} ${rev.unit} @ ${rev.rate} (${rev.basis})`.slice(0, 5000), newValue: `${note} ${plan.samePo ? `Amendment on order ${order.poNumber} (was ${order.amendmentNo ?? '–'})` : `Alias ${plan.poNo} -> order ${order.poNumber}`}`.slice(0, 5000), ...auditUser(user) },
    });
  });
  mcRel?.mcArrivedLater(order.id, mcBefore, user.name, 'fresh PO / MC applied');
  const done = conv as { converted: number; oldPo: string } | null;
  if (done) return `${note} Provisional lines are now the PO lines (same lines, every entry kept); PO no. ${done.oldPo} -> ${plan.poNo} (the old no. still finds the order).`;
  return `${note}${plan.samePo ? ' Amendment recorded on the order.' : ` ${plan.poNo} saved on order ${order.poNumber}.`}`;
}

/** Revision withdrawn (client did not confirm, rate dropped …): closed CANCELLED with the reason, nothing on the order changes. */
export async function cancelAwaitedRevision(id: number, reason: string | null, user: AuthUser): Promise<string> {
  if (!(await ready())) throw new UserError(`Apply migration ${AWAITED_REVISION_MIGRATION} first (set up by the app on its next start).`);
  const why = (reason ?? '').trim();
  if (why.length < 5) throw new UserError('Give the reason (at least 5 characters).');
  const [rev] = await prisma.$queryRaw<{ order_id: number }[]>`SELECT order_id FROM order_awaited_revisions WHERE id = ${id}`;
  const n = await prisma.$executeRaw`UPDATE order_awaited_revisions SET status = 'CANCELLED', note = concat_ws(' | ', note, ${`Cancelled: ${why}`}) WHERE id = ${id} AND status = 'AWAITED'`;
  if (!n) throw new UserError('Only an awaited revision can be cancelled.');
  await prisma.editLog.create({ data: { tableName: 'order_awaited_revisions', recordId: id, fieldName: 'status', oldValue: 'AWAITED', newValue: `CANCELLED – ${why}`.slice(0, 5000), ...auditUser(user) } });
  // Backlog 3.10: on a PO-awaited order every entry made against the provisional lines goes to the Admin to decide.
  const flagged = rev ? await flagEntriesForAdmin(Number(rev.order_id), why, user).catch((e: Error) => ` Entries not flagged: ${e.message}`) : '';
  return `Revision cancelled.${flagged}`;
}

/**
 * Fresh PO on a PO-awaited order that has no awaited revision (Puja 18-12-2026, order 30 "PO AWAITED – ADV-300NB-38",
 * booked by a maintenance job without one, so the Apply box never showed): the line typed with the PO (description,
 * unit, qty, rate) is recorded as the revision (basis "Fresh PO entered on the order page") and applied at once through
 * applyFreshPo – same rules, checks and logs. Several PO nos. of one supply: the first is the order's PO no., the rest
 * aliases. Nothing is kept if the apply is refused.
 */
export async function applyFreshPoOnAwaitedOrder(
  orderId: number,
  input: { poNos: string; poDate: string; mcNo?: string | null; description: string; unit: string; qty: number | null; rate: number | null },
  user: AuthUser,
): Promise<string> {
  if (!(await ready())) throw new UserError(`Apply migration ${AWAITED_REVISION_MIGRATION} first (set up by the app on its next start).`);
  const { isPoAwaitedNo } = await import('@/lib/orders/poAwaited');
  const order = await prisma.order.findUnique({ where: { id: orderId }, select: { id: true, poNumber: true } });
  if (!order) throw new UserError('Order not found.');
  if (!isPoAwaitedNo(order.poNumber)) throw new UserError('This order already has its PO no. – use the PO check for a revised PO.');
  const open = await prisma.$queryRaw<{ id: number }[]>`SELECT id FROM order_awaited_revisions WHERE order_id = ${orderId} AND status = 'AWAITED' LIMIT 1`;
  if (open[0]) throw new UserError('This order has an awaited revision – apply the fresh PO on it.');
  const nos = splitPoNos(input.poNos);
  if (!nos.length) throw new UserError('Enter the fresh PO no. as printed.');
  const description = input.description.trim();
  const unit = input.unit.trim().toUpperCase();
  if (description.length < 5) throw new UserError('Enter the item as on the PO.');
  if (!unit) throw new UserError('Enter the unit (NOS, SETS, KG, MT …).');
  if (!(input.qty != null && input.qty > 0)) throw new UserError('Qty must be more than 0.');
  if (!(input.rate != null && input.rate > 0)) throw new UserError('Rate must be more than 0.');
  const fresh: FreshPoInput = { poNo: nos[0], poDate: input.poDate, mcNo: input.mcNo, qty: input.qty, rate: input.rate, extraPoNos: nos.slice(1) };
  try {
    // Same validation as the apply, before anything is written.
    freshPoPlan(order.poNumber, { description, qty: input.qty, unit, rate: input.rate, status: 'AWAITED', basis: '' }, fresh);
  } catch (e) {
    throw new UserError((e as Error).message);
  }
  const basis = `Fresh PO entered on the order page (${nos.join(' / ')})`;
  const [row] = await prisma.$queryRaw<{ id: number }[]>`INSERT INTO order_awaited_revisions (order_id, description, qty, unit, rate, basis, created_by_name) VALUES (${orderId}, ${description}, ${input.qty}, ${unit}, ${input.rate}, ${basis}, ${user.name}) RETURNING id`;
  const id = Number(row.id);
  try {
    return await applyFreshPo(id, fresh, user);
  } catch (e) {
    await prisma.$executeRaw`DELETE FROM order_awaited_revisions WHERE id = ${id} AND status = 'AWAITED'`.catch(() => 0);
    throw e;
  }
}
