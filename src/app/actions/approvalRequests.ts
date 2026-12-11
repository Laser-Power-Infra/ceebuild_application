'use server';

import { read, write, toId } from '@/lib/actionResult';
import { ADMIN_ROLES } from '@/lib/auth/server';
import { isFactoryLogin, rolesWith } from '@/lib/auth/permissions';
import { currentRole } from '@/lib/useCanEdit';
import { maskOrderRefs, worksOrderNo } from '@/lib/orders/worksOrder';
import { createApprovalRequest, decideApprovalRequest, listApprovalRequests, withdrawApprovalRequest } from '@/modules/approvalRequests/server';

// Production approval requests (Puja 28-11-2026): Production requests, Admin decides.
export async function listApprovalRequestsAction(filter: unknown) {
  const f = (filter && typeof filter === 'object' ? filter : {}) as { status?: unknown; orderId?: unknown };
  return read(async () => {
    const rows = await listApprovalRequests({ status: typeof f.status === 'string' ? f.status : 'PENDING', orderId: f.orderId ? Number(f.orderId) : undefined });
    // Rule 241 (Puja 11-12-2026): a Factory / QC login sees the order by its works order no. – PO no. masked in the summary.
    if (!isFactoryLogin(await currentRole())) return rows;
    return rows.map((r) => (r.orderId ? { ...r, order: worksOrderNo(r.orderId), summary: maskOrderRefs(r.summary, { poNumber: r.order }, r.orderId) } : r));
  });
}
export async function requestApprovalAction(input: unknown) {
  return write((user) => createApprovalRequest((input && typeof input === 'object' ? input : {}) as Record<string, unknown>, user), { roles: rolesWith('production.edit') });
}
export async function decideApprovalRequestAction(id: unknown, approve: unknown, remark: unknown) {
  return write((user) => decideApprovalRequest(toId(id, 'request'), approve === true, remark, user), { roles: ADMIN_ROLES });
}
export async function withdrawApprovalRequestAction(id: unknown) {
  return write((user) => withdrawApprovalRequest(toId(id, 'request'), user), { roles: rolesWith('production.edit') });
}
