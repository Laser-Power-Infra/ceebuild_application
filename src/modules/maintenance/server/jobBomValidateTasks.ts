// BOM_VALIDATE_TASKS_0912 (Puja 09-12-2026): stock-assign requests #15 / #24 (UA25Y-00013), #26 (BG26Y-00007) and
// #22 (BB26Y-00017) were rejected because the orders' BOMs are not validated – stock is waiting for them.
//  Dry run = per order: latest BOM status, the requests rejected for the draft BOM, the decision (task for Satya /
//            already open / BOM already validated -> stock re-match / not live) and Satya's login found.
//  Apply   = (1) a brief request whose remark does not name the reason gets it in edit_logs (field reject_reason, so the
//            generic rule sees it); (2) one "Validate the BOM" task per order (admin_tasks, source BOM_VALIDATE,
//            assigned to Satya – shown on his My tasks, closed by itself when the BOM is validated); (3) an order whose
//            BOM is already validated gets the stock re-match now (same path as after "✓ Correct BOM").
//            Nothing is mailed / sent on WhatsApp.
//  Undo    = the run's open tasks and its pending stock-assign requests go (edit_logs stay – audit).
// Pure rules: src/lib/satya/bomValidatedRematch.ts (tests/bomValidatedRematch.test.ts).
import type { AuthUser } from '@/lib/auth/server';
import { FACTORY_OWNER_NAME, OFFICE_OWNER_NAME } from '@/lib/people/owners';
import { needUser, type JobCtx, type JobReport } from './jobTypes';
import { bomTaskDecision, rematchDecision, saysBomNotValidated } from '@/lib/satya/bomValidatedRematch';
import { poNoKey } from '@/lib/orders/poNumber';

export const BOM_TASKS_JOB = 'BOM_VALIDATE_TASKS_0912';
export const BOM_TASKS_LABEL =
  'Stock waiting – BOMs to validate (Puja 09-12-2026): stock-assign requests #15 / #24 (UA25Y-00013), #26 (BG26Y-00007), #22 (BB26Y-00017) – and any other request rejected with "BOM not validated" – give Satya a "Validate the BOM" task on his My tasks (no mail / WhatsApp; closed by itself when the BOM is validated). Once a BOM is validated, the stock match (STOCK_TO_INDENTS_0912 logic) re-runs for that order and raises fresh stock-assign requests (auto rule, else Puja). Dry run = list; apply = tasks (+ re-match for a BOM already validated); Undo = open tasks and pending requests of the run deleted';
/** Puja's brief: order -> request(s) rejected for the draft BOM. */
const BRIEF: { po: string; requests: number[] }[] = [
  { po: 'UA25Y-00013', requests: [15, 24] },
  { po: 'BG26Y-00007', requests: [26] },
  { po: 'BB26Y-00017', requests: [22] },
];
const NOTE = 'stock waiting – Puja 09-12-2026';
const REASON_TAG = 'BOM not validated (Puja 09-12-2026)';

type Row = Record<string, unknown>;

export async function runBomValidateTasks(ctx: JobCtx): Promise<JobReport> {
  const user = needUser(ctx);
  const apply = ctx.apply && !!user;
  const { prisma } = await import('@/lib/prisma');
  const { assignRequestFacts, lastRematchAt, bomOwnerUser, afterBomValidated, BOM_TASK_SOURCE, REJECT_REASON_FIELD } = await import('@/modules/satya/server/bomValidatedRematch');

  // ---------------------------------------------------------------- brief requests
  const briefIds = BRIEF.flatMap((b) => b.requests);
  const briefReqs = await prisma.approvalRequest.findMany({ where: { id: { in: briefIds } }, select: { id: true, type: true, status: true, orderId: true, remark: true, result: true } });
  const orders = await prisma.order.findMany({ select: { id: true, poNumber: true, cancelStatus: true } });
  const byKey = new Map(orders.map((o) => [poNoKey(o.poNumber), o]));
  const briefRows: Row[] = [];
  const toTag: number[] = [];
  const named = new Set<number>();
  for (const b of BRIEF) {
    const o = byKey.get(poNoKey(b.po));
    if (o) named.add(o.id);
    for (const id of b.requests) {
      const r = briefReqs.find((x) => x.id === id);
      let check = 'OK';
      if (!o) check = `Order ${b.po} not found`;
      else if (!r) check = 'Request not found';
      else if (r.type !== 'STOCK_ASSIGN') check = `Not a stock-assign request (${r.type})`;
      else if (r.orderId !== o.id) check = `Request is on another order (#${r.orderId ?? '–'})`;
      else if (r.status !== 'REJECTED') check = `Status ${r.status} – not rejected`;
      const named_ = saysBomNotValidated(r?.remark) || saysBomNotValidated(r?.result);
      if (check === 'OK' && !named_) toTag.push(id);
      briefRows.push({ Order: b.po, Request: `#${id}`, Status: r?.status ?? '–', Remark: r?.remark ?? '', Check: check, 'Reason in remark': check !== 'OK' ? '–' : named_ ? 'yes' : apply ? `no – "${REASON_TAG}" recorded (edit_logs)` : `no – "${REASON_TAG}" to be recorded on apply` });
    }
  }
  if (apply) {
    for (const id of toTag) await prisma.editLog.create({ data: { tableName: 'approval_requests', recordId: id, fieldName: REJECT_REASON_FIELD, oldValue: null, newValue: REASON_TAG, userId: user!.id, userName: user!.name } });
  }

  // ---------------------------------------------------------------- orders with a rejection for the draft BOM
  const rejectedOrders = (await prisma.approvalRequest.findMany({ where: { type: 'STOCK_ASSIGN', status: 'REJECTED', orderId: { not: null } }, select: { orderId: true }, distinct: ['orderId'] })).map((r) => r.orderId!);
  const ids = [...new Set([...rejectedOrders, ...named])];
  const facts = await assignRequestFacts(ids);
  // Brief requests not yet tagged count in the dry run as if tagged (what the apply will see).
  if (!apply) for (const fs of facts.values()) for (const f of fs) if (toTag.includes(f.id)) f.result = [f.result, REASON_TAG].filter(Boolean).join(' | ');
  const last = await lastRematchAt(ids);
  const latest = ids.length
    ? await prisma.$queryRawUnsafe<{ order_id: number; id: number; status: string }[]>(`SELECT DISTINCT ON (order_id) order_id, id, status FROM bom_uploads WHERE order_id = ANY($1::int[]) ORDER BY order_id, id DESC`, ids)
    : [];
  const bomOf = new Map(latest.map((u) => [u.order_id, u]));
  const openTasks = new Set((await prisma.adminTask.findMany({ where: { status: 'OPEN', source: BOM_TASK_SOURCE, refTable: 'orders', refId: { in: ids } }, select: { refId: true } })).map((t) => t.refId!));
  const owner = await bomOwnerUser();
  const ordById = new Map(orders.map((o) => [o.id, o]));

  const rows: Row[] = [];
  const applied: Row[] = [];
  const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
  for (const id of ids) {
    const o = ordById.get(id);
    if (!o) continue;
    const bom = bomOf.get(id) ?? null;
    const reqs = facts.get(id) ?? [];
    const live = !o.cancelStatus;
    const t = bomTaskDecision({ live, bomStatus: bom?.status ?? null, requests: reqs, openTask: openTasks.has(id) });
    if (!t.requestIds.length && !named.has(id)) continue; // rejected for another reason – not this job's
    const rm = bom?.status === 'CORRECT' ? rematchDecision({ live, bomStatus: bom.status, requests: reqs, lastRunAt: last.get(id) ?? null }) : null;
    const reqText = t.requestIds.map((x) => `#${x}`).join(', ') || '–';
    const decision = t.ok ? `Task for ${owner?.name ?? 'Satya (login not found)'}` : rm ? (rm.ok ? 'BOM validated – stock re-match' : `BOM validated – ${rm.why}`) : t.why;
    const row: Row = { Order: o.poNumber, 'Named in brief': named.has(id) ? 'yes' : '', 'Latest BOM': bom ? `#${bom.id} ${bom.status}` : 'none', 'Rejected for draft BOM': reqText, Decision: decision };
    rows.push(row);
    if (!apply) continue;
    if (t.ok) {
      const title = `Validate the BOM – ${o.poNumber}`.slice(0, 200);
      const details = `${NOTE}: stock-assign request(s) ${reqText} rejected – BOM not validated. Open the order › BOM, check it and press "✓ Correct BOM"${bom ? '' : ' (upload the BOM first)'}; the stock match then re-runs by itself and fresh stock-assign requests are raised.`;
      const task = await prisma.adminTask.create({
        data: { title, details, assignedToUserId: owner?.id ?? null, assignedToName: owner?.name ?? FACTORY_OWNER_NAME, dueDate: new Date(`${today}T00:00:00Z`), source: BOM_TASK_SOURCE, refTable: 'orders', refId: id, createdByName: user!.name },
      });
      await prisma.editLog.create({ data: { tableName: 'admin_tasks', recordId: task.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ title, assignedTo: owner?.name ?? FACTORY_OWNER_NAME, order: o.poNumber, requests: t.requestIds, job: BOM_TASKS_JOB }).slice(0, 4000), userId: user!.id, userName: user!.name } });
      applied.push({ Order: o.poNumber, Action: 'Task added', Result: `task #${task.id} for ${owner?.name ?? 'Satya (no login – assign on Users & tasks)'}` });
    } else if (rm?.ok && bom) {
      const au = { id: user!.id, name: user!.name, username: 'maintenance', role: 'Admin' } as AuthUser;
      // Stock re-match only (this job's scope and Undo); drafts planned on the draft BOM: INDENT_ALL_OPEN_1112.
      const note = await afterBomValidated(id, bom.id, au, { remakeDraftIndent: false });
      applied.push({ Order: o.poNumber, Action: 'Stock re-match', Result: note || 'nothing raised' });
    }
  }

  const report: JobReport = {
    Summary: [
      { Item: 'Mode', Value: apply ? 'APPLY – tasks added / stock re-matched (edit_logs)' : 'Dry run – list only' },
      { Item: 'Satya login (task owner)', Value: owner ? `${owner.name} (user #${owner.id})` : 'not found – tasks added without a login (assign on Users & tasks)' },
      { Item: 'Orders', Value: rows.length },
      { Item: 'Tasks', Value: rows.filter((r) => String(r.Decision).startsWith('Task')).length },
      { Item: 'Stock re-match now (BOM already validated)', Value: rows.filter((r) => r.Decision === 'BOM validated – stock re-match').length },
      { Item: 'Where Satya sees it', Value: 'My tasks › Tasks given to me (link to the order BOM); closed by itself on "✓ Correct BOM"' },
      { Item: 'After validation', Value: 'confirmBom -> afterBomValidated: STOCK_TO_INDENTS_0912 matching (priority + least wastage over all orders), requests only for this order; reserved / held rows never offered; auto rule as usual, the rest to Puja; once per validation (edit_logs orders.stock_rematch_after_bom)' },
      { Item: 'Mail / WhatsApp', Value: 'none' },
    ],
    'Brief requests': briefRows,
    Orders: rows,
  };
  if (apply) report.Applied = applied;
  return report;
}
