'use server';

import { read, write } from '@/lib/actionResult';
import { rolesWith } from '@/lib/auth/permissions';
import { assertCan } from '@/lib/useCanEdit';
import { decideDormant, dormantOrders } from '@/modules/orders/server/dormant';

// Dormant open orders (Puja 01-12-2026, item 24). View: orders.view; decisions: Admin (orders.cancel).
export async function dormantOrdersAction(days: unknown) {
  return read(async () => {
    await assertCan('orders.view');
    return dormantOrders(Number(days));
  });
}
export async function decideDormantAction(input: unknown) {
  return write((user) => decideDormant(input, user), { roles: rolesWith('orders.cancel') });
}
