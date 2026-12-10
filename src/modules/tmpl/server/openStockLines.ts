import { isAdminRole } from '@/lib/auth/session';
import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { applyAllocation } from '@/modules/satya/server/openStock';
import { splitLines } from '@/lib/tmpl/rules';

/**
 * SAT-05 "Approve allocation (Puja: whole order or line-wise)". Whole order = the existing approval request
 * (Approve on /approvals). Line-wise = Puja ticks the lines here: the ticked lines are applied through the
 * same applyAllocation (bars reserved / cut pieces booked), the others are rejected, and the request closes
 * as APPROVED with "line-wise" in its result. Admin only.
 */
export async function approveAllocationLines(requestId: number, pickedRaw: unknown[], remarkRaw: unknown, admin: AuthUser) {
  if (!isAdminRole(admin.role)) throw new UserError('Only Puja (Admin) approves stock allocations.');
  const remark = String(remarkRaw ?? '').trim().slice(0, 500);
  const picked = pickedRaw.map(Number).filter((n) => Number.isInteger(n) && n > 0);
  const claimed = await prisma.approvalRequest.updateMany({ where: { id: requestId, status: 'PENDING', type: 'STOCK_ALLOCATION' }, data: { status: 'APPLYING', decidedById: admin.id, decidedByName: admin.name, decidedAt: new Date(), remark: remark || null } });
  if (!claimed.count) throw new UserError('This allocation request is no longer pending.');
  const req = await prisma.approvalRequest.findUniqueOrThrow({ where: { id: requestId } });
  const lines = await prisma.stockAllocation.findMany({ where: { approvalRequestId: requestId, status: 'PENDING' }, select: { id: true, markNo: true, pcs: true } });
  const { approve, reject } = splitLines(lines.map((l) => l.id), picked);
  if (!approve.length) {
    await prisma.approvalRequest.update({ where: { id: requestId }, data: { status: 'PENDING', decidedById: null, decidedByName: null, decidedAt: null } });
    throw new UserError('Tick at least one line to approve (or Reject the whole request on Approvals).');
  }
  if (reject.length && remark.length < 3) {
    await prisma.approvalRequest.update({ where: { id: requestId }, data: { status: 'PENDING', decidedById: null, decidedByName: null, decidedAt: null } });
    throw new UserError('Give the reason for the lines not approved.');
  }
  let result: string;
  try {
    const msg = await applyAllocation(req.orderId!, { allocationIds: approve }, remark || 'approved line-wise', admin);
    if (reject.length) {
      await prisma.stockAllocation.updateMany({ where: { id: { in: reject }, status: 'PENDING' }, data: { status: 'REJECTED', decidedAt: new Date() } });
      await prisma.editLog.createMany({ data: reject.map((id) => ({ tableName: 'stock_allocations', recordId: id, fieldName: 'status', oldValue: 'PENDING', newValue: `REJECTED (line-wise): ${remark}`, ...auditUser(admin) })) });
    }
    result = `Line-wise: ${approve.length} line(s) approved, ${reject.length} rejected. ${msg}`.slice(0, 1000);
    await prisma.approvalRequest.update({ where: { id: requestId }, data: { status: 'APPROVED', result } });
    await prisma.editLog.create({ data: { tableName: 'approval_requests', recordId: requestId, fieldName: 'status', oldValue: 'PENDING', newValue: `APPROVED: ${result}`, ...auditUser(admin) } });
  } catch (e) {
    await prisma.approvalRequest.update({ where: { id: requestId }, data: { status: 'PENDING', decidedById: null, decidedByName: null, decidedAt: null, result: `Last line-wise approve failed: ${(e as Error).message.slice(0, 300)}` } });
    throw e;
  }
  // Stock first (Puja 10-12-2026): the approved lines' uncut plan comes down, after the approval committed (never throws).
  const plan = await import('@/modules/production/server/stockPlanReduce')
    .then((m) => m.afterStockApproval(requestId, { id: admin.id, name: admin.name }))
    .catch(() => null);
  return plan ? `${result} · ${plan}`.slice(0, 1000) : result;
}
