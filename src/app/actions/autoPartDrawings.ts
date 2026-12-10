'use server';

import { read, toId } from '@/lib/actionResult';
import { assertCan } from '@/lib/useCanEdit';
import { autoPartDrawingsStatus } from '@/modules/drawingmap/server/autoPartDrawings';

/** Backlog 1.9: "Auto part drawings: last run <date> · generated N · cannot generate M (reasons)" of one order. */
export async function autoPartDrawingsStatusAction(orderId: unknown) {
  return read(async () => {
    await assertCan('orders.view');
    return autoPartDrawingsStatus(toId(orderId, 'order'));
  });
}
