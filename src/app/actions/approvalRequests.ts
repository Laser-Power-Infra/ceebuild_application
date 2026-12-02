'use server';

import { read, write, toId } from '@/lib/actionResult';
import { ADMIN_ROLES } from '@/lib/auth/server';
import { rolesWith } from '@/lib/auth/permissions';
import { createApprovalRequest, decideApprovalRequest, listApprovalRequests, withdrawApprovalRequest } from '@/modules/approvalRequests/server';

// Production approval requests (Puja 28-11-2026): Production requests, Admin decides.
export async function listApprovalRequestsAction(filter: unknown) {
  const f = (filter && typeof filter === 'object' ? filter : {}) as { status?: unknown; orderId?: unknown };
  return read(() => listApprovalRequests({ status: typeof f.status === 'string' ? f.status : 'PENDING', orderId: f.orderId ? Number(f.orderId) : undefined }));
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
