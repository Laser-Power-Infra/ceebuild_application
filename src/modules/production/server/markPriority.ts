import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { buildMarkPriorityMap, callMarks, markKey, parseMarkPriority, parsePriorityStage, stagePriorityLabel, type MarkPriorityMap, type MarkPriorityRow } from '@/lib/planning/markPriority';

// Mark-level, stage-wise production priority (backlog 3.9, Puja 09-12-2026): see src/lib/planning/markPriority.ts.
// Raw SQL – the table comes with migration 20261214140000_mark_stage_priority and is not in the generated client.
// Every read is guarded by to_regclass (also inside plan transactions: a missing table never aborts them).

export const MARK_PRIORITY_MIGRATION = '20261214140000_mark_stage_priority';
const sql = Prisma.sql;

type Db = Pick<typeof prisma, '$queryRaw'>;

async function ready(db: Db = prisma): Promise<boolean> {
  const r = await db.$queryRaw<{ t: string | null }[]>`SELECT to_regclass('public.mark_stage_priority')::text AS t`.catch(() => [{ t: null }]);
  return !!r[0]?.t;
}

interface Row {
  order_id: number;
  mark_no: string;
  stage: string | null;
  priority: number;
  reason: string | null;
  set_by_name: string | null;
  set_at: Date;
}

const toRow = (r: Row): MarkPriorityRow => ({
  orderId: Number(r.order_id),
  markNo: r.mark_no,
  stage: r.stage,
  priority: Number(r.priority),
  reason: r.reason,
  setByName: r.set_by_name,
  setAt: r.set_at ? new Date(r.set_at).toISOString() : null,
});

/** Mark priorities of these orders (all orders when not given); empty when the migration is not applied. */
export async function markPriorityRows(orderIds?: number[] | null, db: Db = prisma): Promise<MarkPriorityRow[]> {
  if (orderIds && !orderIds.length) return [];
  if (!(await ready(db))) return [];
  const rows = await db.$queryRaw<Row[]>(
    sql`SELECT order_id, mark_no, stage, priority, reason, set_by_name, set_at FROM mark_stage_priority ${orderIds ? sql`WHERE order_id IN (${Prisma.join(orderIds)})` : sql``} ORDER BY order_id, mark_no, stage NULLS FIRST`,
  );
  return rows.map(toRow);
}

/** Lookup map for sorting (empty map when none / migration not applied – never throws). */
export async function markPriorityMap(orderIds?: number[] | null, db: Db = prisma): Promise<MarkPriorityMap> {
  try {
    return buildMarkPriorityMap(await markPriorityRows(orderIds, db));
  } catch (e) {
    console.error('[mark priority] read', e);
    return new Map();
  }
}

export interface MarkPriorityView {
  ready: boolean;
  /** BOM marks of the order's latest BOM (BOM order), plus marks that only have a priority row. */
  marks: string[];
  rows: MarkPriorityRow[];
  /** Inspection calls / offers of the order (not cancelled) with their marks. */
  calls: { id: number; label: string; status: string; marks: string[] }[];
}

/** Order page panel: marks, priorities and the order's inspection calls / offers. */
export async function orderMarkPriorityView(orderId: number): Promise<MarkPriorityView> {
  const ok = await ready();
  const [bom, rows, calls] = await Promise.all([
    prisma.$queryRaw<{ mark: string }[]>(sql`SELECT p.mark_no AS mark FROM bom_pieces p
      WHERE p.upload_id = (SELECT id FROM bom_uploads WHERE order_id = ${orderId} ORDER BY id DESC LIMIT 1) AND btrim(coalesce(p.mark_no, '')) <> '' AND NOT p.scope_removed AND NOT p.client_supply
      ORDER BY p.row_no`).catch(() => []),
    ok ? markPriorityRows([orderId]) : Promise.resolve([]),
    prisma.inspectionCall
      .findMany({ where: { orderId, status: { not: 'CANCELLED' } }, select: { id: true, callNo: true, status: true, proposedDate: true, lines: { select: { markNo: true } } }, orderBy: { id: 'desc' } })
      .catch(() => []),
  ]);
  const seen = new Set<string>();
  const marks: string[] = [];
  for (const m of [...bom.map((b) => b.mark), ...rows.map((r) => r.markNo)]) {
    const k = markKey(m);
    if (seen.has(k)) continue;
    seen.add(k);
    marks.push(m.trim());
  }
  return {
    ready: ok,
    marks,
    rows,
    calls: calls.map((c) => ({
      id: c.id,
      label: `${c.callNo ?? `Draft call #${c.id}`}${c.proposedDate ? ` · proposed ${c.proposedDate.toISOString().slice(0, 10).split('-').reverse().join('-')}` : ''}`,
      status: c.status,
      marks: callMarks(c.lines),
    })),
  };
}

const logText = (p: number | null, stage: string | null, reason: string | null) => (p === null ? 'none' : `P${p} – ${stagePriorityLabel(stage)}${reason ? ` (${reason})` : ''}`);

async function upsertOne(tx: Prisma.TransactionClient, orderId: number, mark: string, stage: string | null, priority: number | null, reason: string | null, user: AuthUser): Promise<boolean> {
  const [before] = await tx.$queryRaw<Row[]>(sql`SELECT * FROM mark_stage_priority WHERE order_id = ${orderId} AND mark_no = ${mark} AND coalesce(stage, '') = ${stage ?? ''}`);
  if (priority === null) {
    if (!before) return false;
    await tx.$executeRaw(sql`DELETE FROM mark_stage_priority WHERE order_id = ${orderId} AND mark_no = ${mark} AND coalesce(stage, '') = ${stage ?? ''}`);
  } else {
    if (before && Number(before.priority) === priority && (before.reason ?? null) === reason) return false;
    await tx.$executeRaw(sql`INSERT INTO mark_stage_priority (order_id, mark_no, stage, priority, reason, set_by_name, set_at)
      VALUES (${orderId}, ${mark}, ${stage}, ${priority}, ${reason}, ${user.name}, now())
      ON CONFLICT (order_id, mark_no, (coalesce(stage, ''))) DO UPDATE SET priority = EXCLUDED.priority, reason = EXCLUDED.reason, set_by_name = EXCLUDED.set_by_name, set_at = now()`);
  }
  await tx.editLog.create({
    data: {
      tableName: 'mark_stage_priority',
      recordId: orderId,
      fieldName: `priority ${mark}${stage ? ` @ ${stage}` : ''}`.slice(0, 100),
      oldValue: before ? logText(Number(before.priority), before.stage, before.reason) : 'none',
      newValue: logText(priority, stage, reason).slice(0, 5000),
      ...auditUser(user),
    },
  });
  return true;
}

/** Set (1..5) or clear one mark's priority for a stage (empty = all stages); logged in edit_logs. */
export async function setMarkPriority(orderId: number, input: { markNo: unknown; stage: unknown; priority: unknown; reason: unknown }, user: AuthUser): Promise<string> {
  if (!(await ready())) throw new UserError(`Apply migration ${MARK_PRIORITY_MIGRATION} first (set up by the app on its next start).`);
  const mark = markKey(String(input.markNo ?? ''));
  if (!mark) throw new UserError('Pick a mark.');
  let stage: string | null;
  let priority: number | null;
  try {
    stage = parsePriorityStage(input.stage);
    priority = parseMarkPriority(input.priority);
  } catch (e) {
    throw new UserError((e as Error).message);
  }
  const reason = String(input.reason ?? '').trim().slice(0, 300) || null;
  if (priority !== null && !reason) throw new UserError('Give a reason for the priority.');
  const order = await prisma.order.findUnique({ where: { id: orderId }, select: { id: true } });
  if (!order) throw new UserError('Order not found.');
  const changed = await prisma.$transaction((tx) => upsertOne(tx, orderId, mark, stage, priority, reason, user));
  if (!changed) return `${mark}: no change.`;
  return priority === null ? `${mark}: priority cleared (${stagePriorityLabel(stage)}).` : `${mark}: priority ${priority} – ${stagePriorityLabel(stage)}.`;
}

/** Priority 1 (all stages) for every mark of an inspection call / offer of this order; logged per mark. */
export async function priorityOneForCall(orderId: number, callId: number, reasonIn: unknown, user: AuthUser): Promise<string> {
  if (!(await ready())) throw new UserError(`Apply migration ${MARK_PRIORITY_MIGRATION} first (set up by the app on its next start).`);
  const call = await prisma.inspectionCall.findUnique({ where: { id: callId }, select: { id: true, orderId: true, callNo: true, status: true, lines: { select: { markNo: true } } } });
  if (!call || call.orderId !== orderId) throw new UserError('Inspection call not found on this order.');
  if (call.status === 'CANCELLED') throw new UserError('This inspection call is cancelled.');
  const marks = callMarks(call.lines).map(markKey);
  if (!marks.length) throw new UserError('This inspection call has no marks.');
  const name = call.callNo ?? `draft call #${call.id}`;
  const reason = (String(reasonIn ?? '').trim() || `Offered to the client – inspection call ${name}`).slice(0, 300);
  let n = 0;
  await prisma.$transaction(async (tx) => {
    for (const m of marks) if (await upsertOne(tx, orderId, m, null, 1, reason, user)) n++;
  });
  return `Priority 1 set for ${n} of ${marks.length} mark(s) of ${name}${n < marks.length ? ' (the rest already had it)' : ''}.`;
}
