'use server';

import { read, write, toId, UserError } from '@/lib/actionResult';
import { assertCan } from '@/lib/useCanEdit';
import { rebuildRows, runRebuildStep, REBUILD_STEPS, type RebuildStep } from '@/modules/orders/server/rebuild';

/** Order Rebuild list: live orders with what is wrong per section (BOM / AD / part drawing / indent / job card). */
export async function rebuildRowsAction(onlyProblems: unknown, orderId?: unknown) {
  return read(async () => {
    await assertCan('orders.view');
    return rebuildRows({ onlyProblems: onlyProblems === true, orderId: orderId ? toId(orderId, 'order') : undefined });
  }, 'Could not load the orders');
}

/** One section (or 'ALL' = Re-BOM → AD → Part drawing → Indent → Job card) for one order. */
export async function rebuildStepAction(orderId: unknown, step: unknown) {
  return write(async (user) => {
    const s = String(step);
    if (s !== 'ALL' && s !== 'BOM_FORCE' && !REBUILD_STEPS.includes(s as RebuildStep)) throw new UserError('Unknown step.');
    return runRebuildStep(toId(orderId, 'order'), s as RebuildStep | 'ALL' | 'BOM_FORCE', user);
  }, { fallback: 'Could not run the step' });
}
