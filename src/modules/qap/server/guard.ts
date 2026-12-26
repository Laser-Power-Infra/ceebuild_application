import 'server-only';
import { Prisma } from '@prisma/client';
import { UserError } from '@/lib/actionResult';
import { DISPATCH_CHECKPOINT, dccCovers } from '@/lib/qap/rules';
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

/**
 * Dispatch / invoice block: hold point 7.1 released AND the purchaser's DCC on file as an F-08
 * (DISPATCH_CLEARANCE) QA record of the order / consignment (Puja 01-12-2026: "no invoice or e-way
 * bill until the DCC is uploaded"). Orders without a QAP, or with QAP not required, are not affected.
 */
export async function assertDispatchCleared(tx: Prisma.TransactionClient, orderId: number, o: { what?: string; dispatchId?: number | null } = {}) {
  const what = o.what ?? 'Dispatch (dispatch clearance)';
  const q = await tx.orderQap.findUnique({ where: { orderId }, select: { id: true } });
  if (!q) return;
  // QAP not required for this order (Bihar / KESCo / Assam): a QAP made earlier never holds dispatch or invoice
  // (Puja 25-12-2026 "QAP nahi hai, hatao") – the same as hold 4.1 since 20-12-2026.
  if (await import('@/modules/qa/server/qapScope').then((m) => m.qapNotRequiredReason(orderId, tx))) return;
  await assertReleased(tx, orderId, DISPATCH_CHECKPOINT, what, true);
  const recs = await tx.qaRecord.findMany({ where: { orderId, form: 'DISPATCH_CLEARANCE', voidedAt: null }, select: { lotType: true, lotId: true, fileKey: true } });
  if (!dccCovers(recs.map((r) => ({ lotType: r.lotType, lotId: r.lotId, hasFile: !!r.fileKey })), o.dispatchId ?? null)) {
    throw new UserError(
      `${what} is blocked: no Dispatch Clearance Certificate (F-08) on file${o.dispatchId ? ' for this consignment or the order' : ''}. Add the DCC record with the certificate on the order's "QA records & compliance" tab.`,
    );
  }
}

/**
 * Galvanising OUT challan block: hold point 4.1 (release for galvanizing), per fab lot (QA phase 2):
 * the order-level release (existing data) releases everything; otherwise the 4.1 releases recorded
 * per fab lot (marks + pieces) must cover what was already sent OUT plus this challan.
 */
export async function assertGalvReleased(tx: Prisma.TransactionClient, orderId: number, lines: { markNo: string; pieces: number }[]) {
  return assertGalvLotReleased(tx, orderId, lines);
}
