'use server';

import { read, toId } from '@/lib/actionResult';
import { assertCan } from '@/lib/useCanEdit';
import { orderMarkDetail } from '@/modules/orders/server/markDetail';

// Order › Overview: order quantity + mark detailing (Puja 20-12-2026) – anyone who can open the order.
export async function orderMarkDetailAction(orderId: unknown) {
  return read(async () => {
    await assertCan('orders.view');
    return orderMarkDetail(toId(orderId, 'order'));
  });
}
