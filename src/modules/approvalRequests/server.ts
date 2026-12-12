import { isAdminRole } from '@/lib/auth/session';
import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { isRequestType, payloadProblem, requestSummary, REQUEST_LABELS, type RequestType } from '@/lib/approvalRequests';
import { updateLot } from '@/modules/rm/server/receipts';
import { generateProductionPlan } from '@/modules/production/server/jobs';
import { cancelOrder, setCancelledMt } from '@/modules/orders/server/mutations';
import { updatePlanSettings } from '@/modules/settings/server';
import { applyCapacityBand, rejectCapacityBand } from '@/modules/factory/server/capacity';
import { applyInstrumentAdd, applyInstrumentCalibration, rejectInstrumentAdd } from '@/modules/factory/server/lab';

/** Factory-floor requests keep a proposed row (band / instrument) that is closed when the request is rejected / withdrawn. */
async function onNotApplied(type: string, payload: unknown, user: AuthUser) {
  const p = obj(payload);
  if (type === 'MACHINE_CAPACITY' && Number(p.bandId) > 0) await rejectCapacityBand(Number(p.bandId), user);
  if (type === 'INSTRUMENT_ADD' && Number(p.instrumentId) > 0) await rejectInstrumentAdd(Number(p.instrumentId), user);
  if (type === 'INSTRUMENT_SPEC' && Number(p.needId) > 0) {
    const { decideInstrumentSpec } = await import('@/modules/factory/server/instrumentNeeds');
    await decideInstrumentSpec(p, false, user);
  }
}

export interface ApprovalRequestView {
  id: number;
  type: RequestType;
  typeLabel: string;
  orderId: number | null;
  order: string | null;
  summary: string;
  payload: Record<string, unknown>;
  reason: string;
  status: string;
  requestedByName: string | null;
  requestedAt: string;
  decidedByName: string | null;
  decidedAt: string | null;
  remark: string | null;
  result: string | null;
  /** Approved by the stock-assign rule ("Auto (rule)", Puja 09-12-2026) or the met-from-stock rule (rule 237). */
  auto?: boolean;
}

const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

function log(tx: Prisma.TransactionClient | typeof prisma, user: AuthUser, id: number, field: string, oldValue: string | null, newValue: string | null) {
  return tx.editLog.create({ data: { tableName: 'approval_requests', recordId: id, fieldName: field, oldValue, newValue, ...auditUser(user) } });
}

/** Production (or anyone) asks Admin for one of the Admin-only approvals. A same open request is not repeated. */
export async function createApprovalRequest(input: Record<string, unknown>, user: AuthUser) {
  const type = String(input.type ?? '');
  if (!isRequestType(type)) throw new UserError('Unknown approval type.');
  const reason = String(input.reason ?? '').trim().slice(0, 1000);
  if (reason.length < 5) throw new UserError('Give the reason (5+ characters).');
  const payload = obj(input.payload);
  const orderId = input.orderId === null || input.orderId === undefined || input.orderId === '' ? null : Number(input.orderId);
  if (orderId !== null && (!Number.isInteger(orderId) || orderId <= 0)) throw new UserError('Invalid order.');
  const problem = payloadProblem(type, payload, orderId);
  if (problem) throw new UserError(problem);
  const summary = requestSummary(type, payload);
  const open = await prisma.approvalRequest.findFirst({ where: { type, orderId, status: 'PENDING', summary } });
  if (open) throw new UserError(`The same request is already pending (#${open.id}).`);
  const refId = type === 'LOT_DECISION' ? Number(payload.lotId) : type === 'STOCK_SCRAP' || type === 'STOCK_ASSIGN' ? Number(payload.stockId) : type === 'ENTRY_DELETE' || type === 'ENTRY_RESTORE' ? Number(payload.refId) : type === 'CUTTING_REVIEW' ? Number(payload.cardId) : type === 'LATE_ENTRY' ? Number(payload.cardLineId) : null;
  const refTable = type === 'ENTRY_DELETE' ? String(payload.refTable ?? '') || null : type === 'ENTRY_RESTORE' ? 'rm_store_stock' : type === 'LATE_ENTRY' ? 'production_card_line' : type === 'LOT_DECISION' ? 'rm_receipt_lots' : type === 'STOCK_ASSIGN' ? 'rm_store_stock' : type === 'STOCK_SCRAP' ? (payload.source === 'CUT_PIECE' ? 'cut_piece_stock' : 'rm_store_stock') : type === 'PLAN_SETTINGS' ? 'plan_settings' : type === 'STOCK_ALLOCATION' ? 'stock_allocations' : type === 'PLAN_EXTRA_ORDERS' ? 'daily_plan' : type === 'CUTTING_REVIEW' ? 'production_card' : orderId ? 'orders' : null;
  // Puja 07-12-2026: an entry waiting for delete approval is on hold – no other request on it meanwhile.
  if (type !== 'ENTRY_DELETE' && refTable && refId) {
    const del = await prisma.approvalRequest.findFirst({ where: { type: 'ENTRY_DELETE', status: { in: ['PENDING', 'APPLYING'] }, refTable, refId }, select: { id: true } });
    if (del) throw new UserError(`This entry is on hold – delete pending approval (#${del.id}).`);
  }
  const r = await prisma.approvalRequest.create({
    data: {
      type,
      orderId,
      refTable,
      refId,
      summary,
      payload: payload as Prisma.InputJsonValue,
      reason,
      requestedById: user.id,
      requestedByName: user.name,
    },
  });
  await log(prisma, user, r.id, 'ALL_FIELDS', 'NONE (New Record)', JSON.stringify({ type, orderId, summary, reason }));
  // Puja 09-12-2026: a stock-assign request is decided by rule at once – clear = auto-approved (same approve path),
  // confusion / wastage above the limit / anything unclear = stays pending for Puja with the reasons.
  // Backlog 3.10 (Puja 08-12-2026): a request that splits an indent line (part of the line from stock) is never
  // auto-approved – Puja decides it.
  if (type === 'STOCK_ASSIGN' && Number(payload.indentLineId) > 0) {
    const rule = 'Indent line split (part of the line from stock) – Puja decides, never auto-approved.';
    await prisma.approvalRequest.updateMany({ where: { id: r.id, status: 'PENDING' }, data: { result: rule } }).catch(() => null);
    return { id: r.id, auto: false, rule };
  }
  if (type === 'STOCK_ASSIGN') {
    try {
      const { autoDecideStockAssign } = await import('@/modules/satya/server/stockAssignAuto');
      const d = await autoDecideStockAssign(r.id, { apply: true });
      return { id: r.id, auto: d.applied, rule: d.rule };
    } catch (e) {
      const msg = `Auto rule check failed – Puja decides: ${(e as Error).message}`.slice(0, 1000);
      await prisma.approvalRequest.updateMany({ where: { id: r.id, status: 'PENDING' }, data: { result: msg } }).catch(() => null);
      return { id: r.id, auto: false, rule: msg };
    }
  }
  return { id: r.id };
}

/** Runs the existing Admin action for the request. Returns a short result text. */
async function apply(type: RequestType, orderId: number | null, p: Record<string, unknown>, remark: string, admin: AuthUser, requestId: number): Promise<string> {
  const oid = orderId ?? 0;
  switch (type) {
    case 'LOT_DECISION': {
      const r = await updateLot(Number(p.lotId), { decision: p.decision, remark: `Approved request: ${remark}`, debitNoteNo: p.debitNoteNo ?? undefined }, admin);
      await generateProductionPlan(r.orderId, admin, 'INCREMENTAL').catch(() => null);
      return `Lot decision set to ${String(p.decision)}.`;
    }
    case 'NOT_TO_BE_CUT': {
      const m = /Store stock #(\d+)/.exec(String(p.source ?? ''));
      if (m) {
        const id = Number(m[1]);
        const row = await prisma.rmStoreStock.findUnique({ where: { id }, select: { notToCut: true } });
        if (row?.notToCut) {
          await prisma.rmStoreStock.update({ where: { id }, data: { notToCut: null, updatedByName: admin.name } });
          await prisma.editLog.create({ data: { tableName: 'rm_store_stock', recordId: id, fieldName: 'not_to_cut', oldValue: row.notToCut, newValue: null, ...auditUser(admin) } });
        }
      }
      const r = await generateProductionPlan(oid, admin, 'INCREMENTAL');
      return `Bars released for planning; reserved ${r.fromStock} pcs from stock, ${r.fromReceipts} pcs from RM received.`;
    }
    case 'REPLAN': {
      const r = await generateProductionPlan(oid, admin, 'REPLAN');
      return `Re-planned: ${r.fromStock} pcs from stock, ${r.fromReceipts} pcs from RM received, ${r.pendingNewRm} pcs pending new RM.`;
    }
    case 'SECTION_SUBSTITUTION':
      // No substitution action exists yet: the approval is the record (Audit Log); the BOM / indent change is made by the office.
      return 'Substitution approved (recorded). Change the BOM / indent section accordingly.';
    case 'ORDER_CANCEL':
      await cancelOrder(oid, { reason: String(p.reason ?? ''), replacedByPo: String(p.replacedByPo ?? ''), cancelDate: String(p.cancelDate ?? new Date().toISOString().slice(0, 10)), note: `Requested by Production: ${String(p.note ?? '')} – ${remark}`.slice(0, 1000), file: null }, admin);
      return 'Order cancelled.';
    case 'ORDER_CLOSE': {
      const action = String(p.action ?? '');
      const o = await prisma.order.findUnique({ where: { id: oid }, select: { cancelStatus: true, poNumber: true } });
      if (!o) throw new UserError('Order not found.');
      const next = action === 'REOPEN' ? null : action === 'SHORT_CLOSE' ? 'SHORT_CLOSED' : 'CLOSED';
      if (action === 'REOPEN' && !o.cancelStatus) return `${o.poNumber} is already open.`;
      await prisma.order.update({ where: { id: oid }, data: { cancelStatus: next, cancelNote: `${action === 'REOPEN' ? 'Reopened for rework' : action === 'SHORT_CLOSE' ? 'Short-closed' : 'Closed'}: ${String(p.note ?? '')} – approved: ${remark}`.slice(0, 1000), cancelDate: action === 'REOPEN' ? null : new Date(), cancelledByName: action === 'REOPEN' ? null : admin.name } });
      await prisma.editLog.create({ data: { tableName: 'orders', recordId: oid, fieldName: 'cancel_status', oldValue: o.cancelStatus, newValue: next ?? 'OPEN (reopened for rework)', ...auditUser(admin) } });
      return `${o.poNumber}: ${action === 'REOPEN' ? 'reopened for rework' : action === 'SHORT_CLOSE' ? 'short-closed' : 'closed'}.`;
    }
    case 'QTY_CUT':
      await setCancelledMt(oid, p.mt, `Approved request: ${remark}`, admin);
      return `Cancelled qty set to ${String(p.mt)} MT.`;
    case 'PLAN_SETTINGS':
      await updatePlanSettings(obj(p.changes), admin);
      return 'Planning Settings saved.';
    case 'MACHINE_CAPACITY':
      return applyCapacityBand(Number(p.bandId), admin);
    case 'INSTRUMENT_ADD':
      return applyInstrumentAdd(Number(p.instrumentId), admin);
    case 'INSTRUMENT_CALIBRATION':
      return applyInstrumentCalibration(p, admin);
    case 'INSTRUMENT_SPEC': {
      const { decideInstrumentSpec } = await import('@/modules/factory/server/instrumentNeeds');
      return decideInstrumentSpec(p, true, admin);
    }
    case 'STOCK_REASSIGN': {
      const { applyReassign } = await import('@/modules/satya/server/reassign');
      return applyReassign(oid, p, remark, admin);
    }
    case 'STOCK_SCRAP': {
      const { applyStockScrap } = await import('@/modules/satya/server/scrap');
      return applyStockScrap(p, remark, admin);
    }
    case 'STOCK_ASSIGN': {
      const { applyStockAssign } = await import('@/modules/satya/server/assign');
      return applyStockAssign(oid, p, remark, admin);
    }
    case 'STOCK_ALLOCATION': {
      const { applyAllocation } = await import('@/modules/satya/server/openStock');
      return applyAllocation(oid, p, remark, admin);
    }
    case 'ENTRY_MAPPING': {
      // R95: the proposal (earliest due) or the pick written in the remark: "bom:<id>", "lot:<id>" or "card:<id>".
      const pick = remark.match(/\b(bom|lot|card)\s*:\s*(\d+)/i);
      const kind = pick ? pick[1].toLowerCase() : Number(p.lotLineId) > 0 ? 'lot' : Number(p.bomLineId) > 0 ? 'bom' : Number(p.cardLineId) > 0 ? 'card' : null;
      const id = pick ? Number(pick[2]) : Number(kind === 'lot' ? p.lotLineId : kind === 'bom' ? p.bomLineId : p.cardLineId);
      if (!kind || !(id > 0)) throw new UserError('No proposal: write the pick in the remark – bom:<id>, lot:<id> or card:<id> (from the options listed).');
      const entryId = Number(p.entryId);
      if (kind === 'lot') {
        const { mapEntryToLot } = await import('@/modules/production/server/addlSupply');
        return (await mapEntryToLot(entryId, id, `approved by ${admin.name}`, admin)).note;
      }
      const { mapManualEntry } = await import('@/modules/production/server/dailyPlan');
      const { setMapSource } = await import('@/modules/production/server/addlSupply');
      const r = await mapManualEntry({ entryId, ...(kind === 'bom' ? { bomLineId: id } : { cardLineId: id }) }, admin);
      await setMapSource(entryId, `${kind} ${id} (approved by ${admin.name})`);
      return r.note;
    }
    case 'INDENT_CHECK': {
      const { issueIndent } = await import('@/modules/rm/server/indents');
      await issueIndent(Number(p.indentId), admin, { override: `Puja approved despite the R96 check: ${remark}` });
      return `Indent ${String(p.indentNo ?? p.indentId)} issued (R96 check overridden).`;
    }
    case 'PLAN_EXTRA_ORDERS': {
      // Puja 06-12-2026: approved pieces go on that date's plan from received material (cards regenerated if drafted).
      const { applyPlanExtra } = await import('@/modules/production/server/receiptPlan');
      return applyPlanExtra(p, admin);
    }
    case 'FIRST_OFF_BLANK': {
      const { applyFirstOffBlank } = await import('@/modules/drawingmap/server/approvedRefs');
      return applyFirstOffBlank(oid, p, remark, admin);
    }
    case 'ENTRY_DELETE': {
      // Puja 07-12-2026: soft delete of a stores / production entry (used check again, stock reversed, logged).
      const { applyEntryDelete } = await import('@/modules/stores/server/entryDelete');
      return applyEntryDelete(p, remark, admin, requestId);
    }
    case 'LATE_ENTRY': {
      const { applyLateEntry } = await import('@/modules/exceptions/server/lateEntry');
      return applyLateEntry(p, remark, admin, requestId);
    }
    case 'SUPPLY_RELEASE': {
      const { applySupplyRelease } = await import('@/modules/exceptions/server/supplyHold');
      return applySupplyRelease(oid, p, remark, admin, requestId);
    }
    case 'ENTRY_RESTORE': {
      const { restoreStoreEntry } = await import('@/modules/exceptions/server/restore');
      return restoreStoreEntry(Number(p.deleteId), `${String(p.reason ?? '')} · approved: ${remark}`, admin, requestId);
    }
    case 'CUTTING_REVIEW': {
      // Backlog 3.7: a 6 am cutting review proposal goes on the card (re-checked on the current card first).
      const { applyCuttingReview } = await import('@/modules/production/server/cuttingReview');
      return applyCuttingReview(p, remark, admin, requestId);
    }
    case 'BOM_REVISION': {
      // Rule 232: BOM Rev n+1 from the newer approved drawing; Draft indent re-planned, issued indent never changed.
      const { applyBomRevision } = await import('@/modules/orderMails/server/bomRevision');
      return applyBomRevision(p, remark, admin, requestId);
    }
    case 'DRAWING_PACK': {
      // Rule 247: the order's drawing pack Released for production; older revisions Superseded (kept).
      const { releaseDrawingPack } = await import('@/modules/drawingmap/server/drawingPack');
      return releaseDrawingPack({ ...p, orderId: p.orderId ?? oid }, remark, admin, requestId);
    }
    case 'PART_DRAWINGS_RELEASE': {
      // Rule 248: every sheet of the request "Approved for production – GM".
      const { applyPartDrawingsRelease } = await import('@/modules/maintenance/server/jobFencingPd');
      return applyPartDrawingsRelease(p, remark, admin, requestId);
    }
  }
}

/** Side effects of a rejection (Satya's app: the material stays with the original order / in stock). */
async function onRejected(type: string, orderId: number | null, p: Record<string, unknown>, id: number, remark: string, admin: AuthUser) {
  if (type === 'STOCK_ALLOCATION' || type === 'STOCK_REASSIGN') {
    const { onSatyaRequestRejected } = await import('@/modules/satya/server/openStock');
    await onSatyaRequestRejected(type, orderId, p, id, remark, admin);
  }
  if (type === 'ENTRY_DELETE') {
    const { onEntryDeleteRejected } = await import('@/modules/stores/server/entryDelete');
    await onEntryDeleteRejected(p, id, remark, admin);
  }
  if (type === 'BOM_REVISION') {
    // Rule 232: reject = remark, the BOM and indents stay as they are.
    const { rejectBomRevision } = await import('@/modules/orderMails/server/bomRevision');
    await rejectBomRevision(p, remark, admin);
  }
  if (type === 'DRAWING_PACK') {
    // Rule 247: reject = remark on the pack files, nothing released (files kept as REJECTED).
    const { closeDrawingPack } = await import('@/modules/drawingmap/server/drawingPack');
    await closeDrawingPack(p, admin, remark, 'REJECTED');
  }
}

/** Admin: approve (runs the change through the existing action) or reject, with a remark. */
export async function decideApprovalRequest(id: number, approve: boolean, remarkRaw: unknown, admin: AuthUser) {
  if (!isAdminRole(admin.role)) throw new UserError('Only an Admin can decide approval requests.');
  const remark = String(remarkRaw ?? '').trim().slice(0, 1000);
  if (!approve && remark.length < 3) throw new UserError('Give the reason for the rejection.');
  // Claim the request first so two Admins cannot apply it twice.
  const claimed = await prisma.approvalRequest.updateMany({ where: { id, status: 'PENDING' }, data: { status: 'APPLYING', decidedById: admin.id, decidedByName: admin.name, decidedAt: new Date(), remark: remark || null } });
  if (!claimed.count) throw new UserError('This request is no longer pending.');
  const r = await prisma.approvalRequest.findUniqueOrThrow({ where: { id } });
  if (!approve) {
    await prisma.approvalRequest.update({ where: { id }, data: { status: 'REJECTED' } });
    await onNotApplied(r.type, r.payload, admin);
    await log(prisma, admin, id, 'status', 'PENDING', `REJECTED: ${remark}`);
    await onRejected(r.type, r.orderId, obj(r.payload), id, remark, admin);
    return { id, status: 'REJECTED' };
  }
  let result: string;
  try {
    result = await apply(r.type as RequestType, r.orderId, obj(r.payload), remark || 'approved', admin, id);
    await prisma.approvalRequest.update({ where: { id }, data: { status: 'APPROVED', result } });
    await log(prisma, admin, id, 'status', 'PENDING', `APPROVED: ${result}`);
  } catch (e) {
    const msg = (e as Error).message.slice(0, 500);
    await prisma.approvalRequest.update({ where: { id }, data: { status: 'PENDING', decidedById: null, decidedByName: null, decidedAt: null, result: `Last approve failed: ${msg}` } });
    await log(prisma, admin, id, 'approve_failed', null, msg);
    if (e instanceof UserError) throw new UserError(`Could not apply: ${msg}`);
    throw e;
  }
  // Stock first (Puja 10-12-2026): stock now covers the order's marks – its uncut plan (cutting jobs, cards, Draft
  // indent) comes down, after the approval committed; never throws (failures logged, retried by stock-first-plan).
  if (r.type === 'STOCK_ALLOCATION' || r.type === 'STOCK_ASSIGN') {
    const plan = await import('@/modules/production/server/stockPlanReduce')
      .then((m) => m.afterStockApproval(id, { id: admin.id, name: admin.name }))
      .catch(() => null);
    if (plan) return { id, status: 'APPROVED', result: `${result} · ${plan}`.slice(0, 1000) };
  }
  return { id, status: 'APPROVED', result };
}

/** The requester (or Admin) withdraws a pending request. */
export async function withdrawApprovalRequest(id: number, user: AuthUser) {
  const r = await prisma.approvalRequest.findUnique({ where: { id } });
  if (!r) throw new UserError('Request not found.');
  if (r.status !== 'PENDING') throw new UserError('Only a pending request can be withdrawn.');
  if (!isAdminRole(user.role) && r.requestedById !== user.id) throw new UserError('Only the requester can withdraw it.');
  await prisma.approvalRequest.update({ where: { id }, data: { status: 'WITHDRAWN', decidedById: user.id, decidedByName: user.name, decidedAt: new Date() } });
  await onNotApplied(r.type, r.payload, user);
  // Rule 247: a withdrawn drawing pack is never released (its files REJECTED, kept).
  if (r.type === 'DRAWING_PACK') await (await import('@/modules/drawingmap/server/drawingPack')).closeDrawingPack(obj(r.payload), user, null, 'WITHDRAWN');
  await log(prisma, user, id, 'status', 'PENDING', 'WITHDRAWN');
  return { id };
}

export async function listApprovalRequests(filter: { status?: string; orderId?: number } = {}): Promise<ApprovalRequestView[]> {
  const rows = await prisma.approvalRequest.findMany({
    where: { ...(filter.status && filter.status !== 'ALL' ? { status: filter.status } : {}), ...(filter.orderId ? { orderId: filter.orderId } : {}) },
    orderBy: [{ status: 'desc' }, { id: 'desc' }],
    take: 500,
  });
  const orderIds = [...new Set(rows.map((r) => r.orderId).filter((x): x is number => !!x))];
  const orders = orderIds.length ? await prisma.order.findMany({ where: { id: { in: orderIds } }, select: { id: true, poNumber: true } }) : [];
  const po = new Map(orders.map((o) => [o.id, o.poNumber]));
  // Entry delete requests (Puja 07-12-2026): is the entry used anywhere NOW (approve fails if it is)?
  const usedNow = new Map<number, string>();
  const delPending = rows.filter((r) => r.type === 'ENTRY_DELETE' && r.status === 'PENDING');
  if (delPending.length) {
    const { entryUseText } = await import('@/modules/stores/server/entryDelete');
    for (const r of delPending.slice(0, 50)) usedNow.set(r.id, await entryUseText(obj(r.payload)).catch((e) => `Used check failed: ${(e as Error).message}`.slice(0, 200)));
  }
  return rows.map((r) => ({
    id: r.id,
    type: r.type as RequestType,
    typeLabel: REQUEST_LABELS[r.type as RequestType] ?? r.type,
    orderId: r.orderId,
    order: r.orderId ? (po.get(r.orderId) ?? `Order #${r.orderId}`) : null,
    summary: r.summary ?? '',
    payload: obj(r.payload),
    reason: r.reason,
    status: r.status,
    requestedByName: r.requestedByName,
    requestedAt: r.requestedAt.toISOString(),
    decidedByName: r.decidedByName,
    decidedAt: r.decidedAt?.toISOString() ?? null,
    remark: r.remark,
    result: usedNow.has(r.id) ? [usedNow.get(r.id), r.result].filter(Boolean).join(' · ') : r.result,
    // Stock-assign rule (09-12-2026) and met-from-stock on issue (rule 237, STOCK_ALLOCATION): same review list.
    auto: (r.type === 'STOCK_ASSIGN' || r.type === 'STOCK_ALLOCATION') && r.decidedByName === 'Auto (rule)',
  }));
}
