import 'server-only';
import { Prisma } from '@prisma/client';
import { UserError } from '@/lib/actionResult';
import { DISPATCH_CHECKPOINT } from '@/lib/qap/rules';
import { assertGalvLotReleased } from '@/modules/qa/server/phase2';

/**
 * The only two QAP hold points that block (Puja 01-12-2026): 4.1 release for galvanizing (no
 * galvanising OUT challan) and 7.1 dispatch clearance (no dispatch / invoice). Every other missing
 * test or record is a "TO BE ARRANGED" flag, never a block. Orders without a QAP are not affected.
 */
async function assertReleased(tx: Prisma.TransactionClient, orderId: number, sl: string, what: string, blockWhenMissing: boolean) {
  const q = await tx.orderQap.findUnique({
    where: { orderId },
    select: { qapNo: true, checkpoints: { where: { sl }, select: { releasedDate: true } } },
  });
  if (!q || (!q.checkpoints.length && !blockWhenMissing)) return;
  if (!q.checkpoints[0]?.releasedDate) {
    throw new UserError(`${what} is blocked: QAP ${q.qapNo} hold point ${sl} is not released. Record the release date on the order's QAP tab first.`);
  }
}

/** Dispatch block: hold point 7.1 (dispatch clearance / DCC). */
export async function assertDispatchCleared(tx: Prisma.TransactionClient, orderId: number) {
  return assertReleased(tx, orderId, DISPATCH_CHECKPOINT, 'Dispatch (dispatch clearance)', true);
}

/**
 * Galvanising OUT challan block: hold point 4.1 (release for galvanizing), per fab lot (QA phase 2):
 * the order-level release (existing data) releases everything; otherwise the 4.1 releases recorded
 * per fab lot (marks + pieces) must cover what was already sent OUT plus this challan.
 */
export async function assertGalvReleased(tx: Prisma.TransactionClient, orderId: number, lines: { markNo: string; pieces: number }[]) {
  return assertGalvLotReleased(tx, orderId, lines);
}
