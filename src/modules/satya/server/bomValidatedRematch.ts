// BOM validated -> stock re-match + Satya's "Validate the BOM" tasks (Puja 09-12-2026: stock-assign requests #15 / #24
// UA25Y-00013, #26 BG26Y-00007, #22 BB26Y-00017 rejected because the BOMs were not validated).
//  - afterBomValidated: called by confirmBom after the commit (never blocks it). Closes the order's open BOM task and,
//    when a stock-assign request of the order was rejected for the draft BOM after the last re-match, re-runs the
//    STOCK_TO_INDENTS_0912 matching for that order only and raises fresh requests (the auto rule applies as usual, the
//    rest go to Puja). Every step in edit_logs; failures logged, never thrown.
//  - BOM tasks are admin_tasks rows (source BOM_VALIDATE, ref orders) shown on the assignee's My tasks.
// Pure rules: src/lib/satya/bomValidatedRematch.ts (tests/bomValidatedRematch.test.ts).
import 'server-only';
import { FACTORY_OWNER_NAME, FACTORY_OWNER_RE, OFFICE_OWNER_NAME, OFFICE_OWNER_RE } from '@/lib/people/owners';
import { prisma } from '@/lib/prisma';
import type { AuthUser } from '@/lib/auth/server';
import { rematchDecision, type AssignRequestFact } from '@/lib/satya/bomValidatedRematch';

export const BOM_TASK_SOURCE = 'BOM_VALIDATE';
/** edit_logs field on orders marking a re-match run (its time = the last re-run). */
export const REMATCH_LOG_FIELD = 'stock_rematch_after_bom';
/** edit_logs field on approval_requests: the rejection reason recorded apart from the remark (Puja's brief). */
export const REJECT_REASON_FIELD = 'reject_reason';

/** Stock-assign requests of an order (facts for the pure rules). */
export async function assignRequestFacts(orderIds: number[]): Promise<Map<number, AssignRequestFact[]>> {
  const out = new Map<number, AssignRequestFact[]>();
  if (!orderIds.length) return out;
  const rows = await prisma.approvalRequest.findMany({
    where: { type: 'STOCK_ASSIGN', orderId: { in: orderIds } },
    select: { id: true, orderId: true, status: true, remark: true, result: true, decidedAt: true },
    orderBy: { id: 'asc' },
  });
  // A rejection whose reason Puja gave elsewhere is tagged in edit_logs (field reject_reason, BOM_VALIDATE_TASKS_0912).
  const tags = rows.length ? await prisma.editLog.findMany({ where: { tableName: 'approval_requests', fieldName: REJECT_REASON_FIELD, recordId: { in: rows.map((r) => r.id) } }, select: { recordId: true, newValue: true } }) : [];
  const tagOf = new Map<number, string>();
  for (const t of tags) tagOf.set(t.recordId, [tagOf.get(t.recordId), t.newValue].filter(Boolean).join(' | '));
  for (const r of rows) {
    const k = r.orderId!;
    const result = [r.result, tagOf.get(r.id)].filter(Boolean).join(' | ') || null;
    (out.get(k) ?? out.set(k, []).get(k)!).push({ id: r.id, status: r.status, remark: r.remark, result, decidedAt: r.decidedAt });
  }
  return out;
}

/** Last re-match time per order (edit_logs). */
export async function lastRematchAt(orderIds: number[]): Promise<Map<number, Date>> {
  if (!orderIds.length) return new Map();
  const rows = await prisma.editLog.findMany({ where: { tableName: 'orders', fieldName: REMATCH_LOG_FIELD, recordId: { in: orderIds } }, select: { recordId: true, createdAt: true } });
  const m = new Map<number, Date>();
  for (const r of rows) if (!m.has(r.recordId) || m.get(r.recordId)! < r.createdAt) m.set(r.recordId, r.createdAt);
  return m;
}

/** The BOM owner's login (Satya): an active user named Satya…, the Production login first. null = not found. */
/** Factory-level owner (Tanmay – Puja 20-12-2026, was Satya): BOM / part drawing / card validation tasks. */
export async function bomOwnerUser(): Promise<{ id: number; name: string } | null> {
  return userByName(FACTORY_OWNER_NAME);
}
/** Office / client coordination owner (Arpan – Puja 20-12-2026, was Satya): QAP, drawings to client, inspection calls. */
export async function officeOwnerUser(): Promise<{ id: number; name: string } | null> {
  return userByName(OFFICE_OWNER_NAME);
}
async function userByName(name: string): Promise<{ id: number; name: string } | null> {
  // Name or username, either spelling (Tanmay / Tanmoy); a duplicate login without surname is skipped when the full one exists.
  const re = name === FACTORY_OWNER_NAME ? FACTORY_OWNER_RE : OFFICE_OWNER_RE;
  const stem = name.slice(0, 4);
  const us = (await prisma.user.findMany({ where: { isActive: true, OR: [{ name: { startsWith: stem, mode: 'insensitive' } }, { username: { startsWith: stem, mode: 'insensitive' } }] }, select: { id: true, name: true, username: true, role: true }, orderBy: { id: 'asc' } }))
    .filter((x) => re.test(x.name) || re.test(x.username));
  const u = us.find((x) => /production|factory/i.test(x.role)) ?? us.find((x) => /\s/.test(x.name.trim())) ?? us[0];
  return u ? { id: u.id, name: u.name } : null;
}

/** Closes the open "Validate the BOM" task(s) of the order (BOM validated). Returns the number closed. */
async function closeBomTasks(orderId: number, user: AuthUser): Promise<number> {
  const open = await prisma.adminTask.findMany({ where: { status: 'OPEN', source: BOM_TASK_SOURCE, refTable: 'orders', refId: orderId }, select: { id: true } });
  for (const t of open) {
    await prisma.$transaction([
      prisma.adminTask.update({ where: { id: t.id }, data: { status: 'CLOSED', closedAt: new Date(), closedByName: user.name } }),
      prisma.editLog.create({ data: { tableName: 'admin_tasks', recordId: t.id, fieldName: 'status', oldValue: 'OPEN', newValue: 'CLOSED – BOM validated', userId: user.id, userName: user.name } }),
    ]);
  }
  return open.length;
}

/**
 * After "✓ Correct BOM" (committed): close the BOM task, make the draft indent planned on the draft BOM again from the
 * ✓ Correct BOM (rule 242 / Puja 11-12-2026 "Draft indent from draft BOM" – before the stock re-match, whose stock-assign
 * requests would hold the Generate; `remakeDraftIndent` false = the caller makes the indent itself, the PO indent job),
 * then re-match stock for the order when a request was rejected for the draft BOM. Never throws; returns a short note
 * (also in edit_logs).
 */
export async function afterBomValidated(orderId: number, uploadId: number, user: AuthUser, opts: { remakeDraftIndent?: boolean } = {}): Promise<string> {
  const notes: string[] = [];
  try {
    const n = await closeBomTasks(orderId, user);
    if (n) notes.push(`${n} BOM task(s) closed`);
  } catch (e) {
    notes.push(`BOM task close failed: ${(e as Error).message}`);
  }
  if (opts.remakeDraftIndent !== false) {
    try {
      const { remakeDraftBomIndents } = await import('@/modules/rm/server/draftBomIndent');
      const r = await remakeDraftBomIndents(orderId, user, { why: `BOM #${uploadId} validated` });
      if (r.action !== 'SKIP') notes.push(`draft indent: ${r.note}`);
      else if (await prisma.order.findFirst({ where: { id: orderId, cancelStatus: null }, select: { id: true } })) {
        // No indent is made from a draft BOM any more (Puja 26-12-2026): the first one is made here, from the validated BOM.
        const { draftIndentFor } = await import('@/modules/drawingCapture/server/autoRead');
        const x = await draftIndentFor(orderId, uploadId, user);
        notes.push(x.note);
        if (x.indentNo) {
          await (await import('@/modules/drawingmap/server/autoApprove')).runIndentAutoApprove({ orderIds: [orderId] }).catch(() => null);
          (await import('@/modules/orders/server/mcRelease')).retryMcReleaseLater({ orderIds: [orderId], why: 'indent made after the BOM was validated' });
        }
      }
    } catch (e) {
      notes.push(`draft indent not made again: ${(e as Error).message}`);
    }
  }
  try {
    const [order, latest, facts, last] = await Promise.all([
      prisma.order.findUnique({ where: { id: orderId }, select: { id: true, poNumber: true, cancelStatus: true } }),
      prisma.bomUpload.findFirst({ where: { orderId }, orderBy: { id: 'desc' }, select: { id: true, status: true } }),
      assignRequestFacts([orderId]),
      lastRematchAt([orderId]),
    ]);
    if (!order) return notes.join('; ');
    const d = rematchDecision({ live: !order.cancelStatus, bomStatus: latest?.id === uploadId ? latest.status : null, requests: facts.get(orderId) ?? [], lastRunAt: last.get(orderId) ?? null });
    if (!d.ok) return notes.join('; ');
    // Claimed first (one run per validation, even if the matching fails half-way).
    await prisma.editLog.create({ data: { tableName: 'orders', recordId: orderId, fieldName: REMATCH_LOG_FIELD, oldValue: `BOM #${uploadId} validated`, newValue: `started – ${d.why}`.slice(0, 4000), userId: user.id, userName: user.name } });
    const { runStockToIndents } = await import('@/modules/maintenance/server/jobStockToIndents');
    const report = await runStockToIndents(
      { apply: true, user: { id: user.id, name: user.name }, files: {} },
      { onlyOrderId: orderId, reasonPrefix: `BOM validated (BOM #${uploadId}) after ${d.requestIds.map((x) => `#${x}`).join(', ')} rejected – BOM not validated:`, payloadExtra: { trigger: 'BOM_VALIDATED', bomUploadId: uploadId, afterRejected: d.requestIds } },
    );
    const applied = (report.Applied ?? []).filter((r) => r.Action === 'Stock-assign request');
    const result = applied.length ? applied.map((r) => `${r.Stock} × ${r.Bars}: ${r.Result}`).join(' | ') : 'no free stock fits the open indent pieces of this order (nothing raised)';
    await prisma.editLog.create({ data: { tableName: 'orders', recordId: orderId, fieldName: REMATCH_LOG_FIELD, oldValue: `BOM #${uploadId} validated`, newValue: `${order.poNumber}: ${result}`.slice(0, 4000), userId: user.id, userName: user.name } });
    notes.push(`stock re-match ${order.poNumber}: ${applied.length} request(s)`);
  } catch (e) {
    const msg = `Stock re-match after BOM #${uploadId} failed: ${(e as Error).message}`;
    notes.push(msg);
    await prisma.editLog.create({ data: { tableName: 'orders', recordId: orderId, fieldName: `${REMATCH_LOG_FIELD}_error`, oldValue: null, newValue: msg.slice(0, 4000), userId: user.id, userName: user.name } }).catch(() => null);
  }
  return notes.join('; ');
}
