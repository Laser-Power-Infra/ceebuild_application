import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { blockReasons, blockText, isPoAwaitedNo, poAwaitedGates, type GateFacts } from '@/lib/orders/poAwaited';

// PO awaited – provisional lines, block reasons, fresh PO conversion, cancel flags (Puja 08-12-2026 brief PART F,
// backlog 3.10). Rules in src/lib/orders/poAwaited.ts. An order booked before the client's PO (PO no. "PO AWAITED – …")
// keeps its lines as provisional: planned, indented, produced, galvanised, inspected and packed; dispatch and invoice
// wait for the fresh PO (exact reason + what clears it shown, never a silent refusal).

type Db = Prisma.TransactionClient | typeof prisma;
const sql = Prisma.sql;

/** Order-level facts for the rules: PO awaited, lines, open revision and its basis. */
export async function orderGateFacts(db: Db, orderId: number): Promise<GateFacts & { poNumber: string }> {
  const o = await db.order.findUnique({ where: { id: orderId }, select: { poNumber: true } });
  if (!o) throw new UserError('Order not found.');
  const poAwaited = isPoAwaitedNo(o.poNumber);
  if (!poAwaited) return { poNumber: o.poNumber, poAwaited, poLines: 0 };
  const [lines, rev] = await Promise.all([
    db.orderPoLine.count({ where: { orderId } }),
    db
      .$queryRaw<{ basis: string; qty: string; unit: string }[]>(sql`SELECT basis, qty::text, unit FROM order_awaited_revisions WHERE order_id = ${orderId} AND status = 'AWAITED' ORDER BY id DESC LIMIT 1`)
      .catch(() => [] as { basis: string; qty: string; unit: string }[]),
  ]);
  return { poNumber: o.poNumber, poAwaited, poLines: lines, revisionAwaited: rev.length > 0, basis: rev[0] ? `${Number(rev[0].qty)} ${rev[0].unit.toLowerCase()} on ${rev[0].basis}`.slice(0, 200) : null };
}

/**
 * Dispatch / invoice of a PO-awaited order: refused with the exact reason and what clears it (Apply fresh PO). Orders
 * with a real PO are not affected. Called inside the dispatch / invoice transaction (registers).
 */
export async function assertPoInFor(db: Db, orderId: number, action: 'DISPATCH' | 'INVOICE') {
  const f = await orderGateFacts(db, orderId);
  if (!f.poAwaited) return;
  const reasons = blockReasons(action, f);
  if (reasons.length) throw new UserError(blockText(action, reasons));
}

export interface PoAwaitedView {
  orderId: number;
  poNumber: string;
  facts: GateFacts;
  lines: { id: number; lineNo: number; description: string; unit: string | null; qty: number | null; rate: number | null; value: number | null }[];
  gates: ReturnType<typeof poAwaitedGates>;
  entries: { label: string; count: number }[];
}

/** Everything about the order's provisional state for the order page (null = the order has a real PO). */
export async function poAwaitedView(orderId: number): Promise<PoAwaitedView | null> {
  const f = await orderGateFacts(prisma, orderId).catch(() => null);
  if (!f || !f.poAwaited) return null;
  const [lines, marks, entries] = await Promise.all([
    prisma.orderPoLine.findMany({ where: { orderId }, orderBy: { lineNo: 'asc' } }),
    markGateFacts(orderId),
    entryCounts(prisma, orderId),
  ]);
  const { poNumber, ...facts } = f;
  return {
    orderId,
    poNumber,
    facts,
    lines: lines.map((l) => ({ id: l.id, lineNo: l.lineNo, description: l.description, unit: l.unit, qty: l.qty == null ? null : Number(l.qty), rate: l.unitRate == null ? null : Number(l.unitRate), value: l.lineValue == null ? null : Number(l.lineValue) })),
    gates: poAwaitedGates({ ...facts, marks }),
    entries,
  };
}

/** Per-mark facts for 4.1 / galvanising OUT (outside-cut pieces waiting for the receipt check). */
async function markGateFacts(orderId: number): Promise<GateFacts[]> {
  const { outsideCutTotals } = await import('@/modules/qa/server/outsideCut');
  const t = await outsideCutTotals([orderId]).catch(() => new Map<string, { passed: number; pending: number }>());
  return [...t.entries()].filter(([, v]) => v.pending > 0).map(([k, v]) => ({ poAwaited: true, poLines: 1, markNo: k.split('|').slice(1).join('|'), receiptCheckPending: v.pending }));
}

/** Entries made against the order's (provisional) lines – listed on the order page and flagged when it is cancelled. */
async function entryCounts(db: Db, orderId: number): Promise<{ label: string; count: number }[]> {
  const one = async (label: string, q: Prisma.Sql) => ({ label, count: Number((await db.$queryRaw<{ c: number }[]>(q).catch(() => [{ c: 0 }]))[0]?.c ?? 0) });
  return Promise.all([
    one('RM indent lines', sql`SELECT count(*)::int AS c FROM rm_indent_lines l JOIN rm_indents i ON i.id = l.indent_id WHERE i.order_id = ${orderId} AND i.status <> 'CANCELLED'`),
    one('Store bars reserved to the order', sql`SELECT count(*)::int AS c FROM rm_store_stock WHERE active AND reserved_indent_no = ${`IND-${orderId}-STOCK`}`),
    one('Stock-assign / allocation requests', sql`SELECT count(*)::int AS c FROM approval_requests WHERE order_id = ${orderId} AND type IN ('STOCK_ASSIGN', 'STOCK_ALLOCATION') AND status IN ('PENDING', 'APPROVED')`),
    one('Production card lines', sql`SELECT count(*)::int AS c FROM production_card_line WHERE order_id = ${orderId}`),
    one('Production entries', sql`SELECT count(*)::int AS c FROM production_entry WHERE order_id = ${orderId}`),
    one('Galvanising challans', sql`SELECT count(*)::int AS c FROM galv_challans WHERE order_id = ${orderId}`),
    one('Outside-cut receipt checks', sql`SELECT count(*)::int AS c FROM outside_cut_receipt_checks WHERE order_id = ${orderId} AND voided_at IS NULL`),
    one('Inspection calls', sql`SELECT count(*)::int AS c FROM inspection_calls WHERE order_id = ${orderId}`),
    one('Packing lists', sql`SELECT count(*)::int AS c FROM packing_lists WHERE order_id = ${orderId}`),
  ]);
}

/**
 * The awaited revision of a PO-awaited order was cancelled: every entry made against its provisional lines goes to the
 * Admin for a decision (her brief: "cancelling flags every entry for Admin decision") – one To do on the Admin's My
 * tasks listing them, nothing is changed or deleted. Logged.
 */
export async function flagEntriesForAdmin(orderId: number, reason: string, user: AuthUser): Promise<string> {
  const f = await orderGateFacts(prisma, orderId).catch(() => null);
  if (!f?.poAwaited) return '';
  const entries = (await entryCounts(prisma, orderId)).filter((e) => e.count > 0);
  if (!entries.length) return ' No entries were made against the provisional lines.';
  const details = `PO awaited order ${f.poNumber} – revision cancelled (${reason}). Decide each entry made against its provisional lines (keep for another order / reverse / scrap): ${entries.map((e) => `${e.label}: ${e.count}`).join('; ')}. Open the order: /orders/${orderId}`;
  const t = await prisma.adminTask.create({
    data: { title: `Decide entries of cancelled PO-awaited order ${f.poNumber}`.slice(0, 300), details: details.slice(0, 5000), assignedToUserId: user.id > 0 ? user.id : null, assignedToName: user.name, status: 'OPEN', source: 'PO_AWAITED_CANCELLED', refTable: 'orders', refId: orderId, createdByName: user.name },
  });
  await prisma.editLog.create({ data: { tableName: 'admin_tasks', recordId: t.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: details.slice(0, 5000), ...auditUser(user) } });
  return ` ${entries.reduce((a, e) => a + e.count, 0)} entr(ies) flagged for the Admin's decision (My tasks › To do).`;
}

/**
 * Fresh PO on a PO-awaited order: the provisional lines become the PO lines – same rows (ids kept, every entry stays
 * on the order), description / qty / rate from the fresh PO; the placeholder PO no. is replaced by the fresh PO no.
 * and kept as an alias of the order (old references still find it). Runs inside applyFreshPo's transaction; logged.
 */
export async function convertProvisionalLines(
  tx: Prisma.TransactionClient,
  orderId: number,
  plan: { poNo: string; poDate: string; poLine: { description: string; unit: string; qty: number; unitRate: number; lineValue: number } },
  user: AuthUser,
): Promise<{ converted: number; oldPo: string } | null> {
  const o = await tx.order.findUnique({ where: { id: orderId }, select: { poNumber: true, poDate: true } });
  if (!o || !isPoAwaitedNo(o.poNumber)) return null;
  const lines = await tx.orderPoLine.findMany({ where: { orderId }, orderBy: { lineNo: 'asc' } });
  const log = (table: string, id: number, field: string, oldV: unknown, newV: unknown) =>
    tx.editLog.create({ data: { tableName: table, recordId: id, fieldName: field, oldValue: oldV == null ? null : String(oldV).slice(0, 5000), newValue: newV == null ? null : String(newV).slice(0, 5000), ...auditUser(user) } });
  if (lines.length === 1) {
    // One provisional line (the usual case): the fresh PO's line replaces its figures on the same row.
    const l = lines[0];
    await tx.orderPoLine.update({ where: { id: l.id }, data: { description: plan.poLine.description, unit: plan.poLine.unit, qty: plan.poLine.qty, unitRate: plan.poLine.unitRate, lineValue: plan.poLine.lineValue } });
    await log('order_po_lines', l.id, 'provisional -> PO line', `${l.description} | ${l.qty ?? '–'} ${l.unit ?? ''} @ ${l.unitRate ?? '–'}`, `${plan.poLine.description} | ${plan.poLine.qty} ${plan.poLine.unit} @ ${plan.poLine.unitRate}`);
  } else if (lines.length === 0) {
    const created = await tx.orderPoLine.create({ data: { orderId, lineNo: 1, description: plan.poLine.description, unit: plan.poLine.unit, qty: plan.poLine.qty, unitRate: plan.poLine.unitRate, lineValue: plan.poLine.lineValue } });
    await log('order_po_lines', created.id, 'ALL_FIELDS', 'NONE (New Record)', `${plan.poLine.description} | ${plan.poLine.qty} ${plan.poLine.unit} @ ${plan.poLine.unitRate}`);
  } else {
    // Several provisional lines: kept as they are (same ids) and now count as the PO lines; the fresh PO ref is noted.
    for (const l of lines) {
      const desc = `${l.description} – ${plan.poNo}`.slice(0, 1000);
      await tx.orderPoLine.update({ where: { id: l.id }, data: { description: desc } });
      await log('order_po_lines', l.id, 'provisional -> PO line', l.description, desc);
    }
  }
  await tx.order.update({ where: { id: orderId }, data: { poNumber: plan.poNo, poDate: new Date(`${plan.poDate}T00:00:00Z`) } });
  await log('orders', orderId, 'po_number', o.poNumber, `${plan.poNo} (fresh PO applied; provisional lines are the PO lines)`);
  const { poNoKey } = await import('@/lib/orders/poNumber');
  await tx.$executeRaw(sql`INSERT INTO order_ref_aliases (order_id, alias, alias_key, source, set_by_name) VALUES (${orderId}, ${o.poNumber}, ${poNoKey(o.poNumber)}, 'PO_AWAITED', ${user.name}) ON CONFLICT (alias_key) DO NOTHING`);
  return { converted: Math.max(1, lines.length), oldPo: o.poNumber };
}
