'use server';

import { toId, write } from '@/lib/actionResult';
import { ADMIN_ROLES } from '@/lib/auth/server';
import { getPoProgress, listPoProfit } from '@/modules/poIntake/server/poProgress';

// Cost, interest and net profit per PO: Admin only (not Production / User / viewers). A read, but
// gated through write() so the role is checked on the server.

export async function poProgressAction(orderId: unknown) {
  return write(() => getPoProgress(toId(orderId, 'order')), { roles: ADMIN_ROLES, fallback: 'Failed to load' });
}

export async function poProfitListAction() {
  return write(() => listPoProfit(), { roles: ADMIN_ROLES, fallback: 'Failed to load' });
}
