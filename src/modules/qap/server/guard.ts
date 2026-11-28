import 'server-only';
import { Prisma } from '@prisma/client';
import { UserError } from '@/lib/actionResult';
import { DISPATCH_CHECKPOINT } from '@/lib/qap/rules';

/**
 * Dispatch block: an order with a QAP cannot be dispatched until hold point 7.1 (dispatch clearance)
 * is released. Orders without a QAP are not affected.
 */
export async function assertDispatchCleared(tx: Prisma.TransactionClient, orderId: number) {
  const q = await tx.orderQap.findUnique({
    where: { orderId },
    select: { qapNo: true, checkpoints: { where: { sl: DISPATCH_CHECKPOINT }, select: { releasedDate: true } } },
  });
  if (!q) return;
  if (!q.checkpoints[0]?.releasedDate) {
    throw new UserError(
      `Dispatch is blocked: QAP ${q.qapNo} hold point ${DISPATCH_CHECKPOINT} (dispatch clearance) is not released. Record the release date on the order's QAP tab first.`,
    );
  }
}
