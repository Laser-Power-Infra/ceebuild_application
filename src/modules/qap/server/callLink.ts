import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import type { AuthUser } from '@/lib/auth/server';
import { audit } from '@/modules/rm/server/common';

type Db = Prisma.TransactionClient | typeof prisma;
const ymd = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);

export interface QapCallContext {
  qapNo: string;
  noticeDays: number;
  checkpoints: { sl: string; kind: string; title: string; releasedDate: string | null; callStatus: string | null }[];
  /** First unreleased hold point (4.1, then 7.1), else null. */
  defaultSl: string | null;
}

/** QAP facts an inspection call needs (null = the order has no QAP: nothing is checked or written). */
export async function qapCallContext(db: Db, orderId: number): Promise<QapCallContext | null> {
  const q = await db.orderQap.findUnique({
    where: { orderId },
    select: {
      qapNo: true,
      rev: true,
      checkpoints: { orderBy: { id: 'asc' }, select: { sl: true, kind: true, title: true, releasedDate: true, callStatus: true } },
      revisions: { orderBy: { rev: 'desc' }, take: 1, select: { record: true } },
    },
  });
  if (!q) return null;
  const fill = ((q.revisions[0]?.record ?? {}) as { fill?: Record<string, string> }).fill ?? {};
  const noticeDays = Number(fill.notice_days) > 0 ? Number(fill.notice_days) : 3;
  const checkpoints = q.checkpoints.map((c) => ({ sl: c.sl, kind: c.kind, title: c.title, releasedDate: ymd(c.releasedDate), callStatus: c.callStatus }));
  const defaultSl = checkpoints.find((c) => c.kind === 'H' && !c.releasedDate)?.sl ?? null;
  return { qapNo: q.qapNo, noticeDays, checkpoints, defaultSl };
}

/**
 * The inspection call writes the call date / status of the QAP checkpoint it offers (Puja
 * 01-12-2026). The planned date is filled from the proposed date when blank. Audited.
 */
export async function syncCheckpointFromCall(
  tx: Prisma.TransactionClient,
  call: { id: number; orderId: number; qapSl: string | null; callNo: string | null; callDate: Date | null; proposedDate: Date | null; scheduledDate?: Date | null; inspector?: string | null },
  status: 'RAISED' | 'SENT' | 'SCHEDULED' | 'INSPECTED',
  user: AuthUser,
) {
  if (!call.qapSl) return;
  const cp = await tx.orderQapCheckpoint.findFirst({ where: { sl: call.qapSl, qap: { orderId: call.orderId } } });
  if (!cp) return;
  const data: Prisma.OrderQapCheckpointUpdateInput = { callId: call.id, callStatus: status, updatedByName: user.name };
  if (call.callDate && (!cp.callDate || cp.callId !== call.id)) data.callDate = call.callDate;
  if (!cp.plannedDate && call.proposedDate) data.plannedDate = call.proposedDate;
  if (status === 'SCHEDULED' && call.scheduledDate && !cp.response) {
    data.response = `Inspection date confirmed ${ymd(call.scheduledDate)}${call.inspector ? ` (${call.inspector})` : ''} – call ${call.callNo ?? `#${call.id}`}`;
    data.responseDate = new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`);
  }
  await tx.orderQapCheckpoint.update({ where: { id: cp.id }, data });
  await audit(tx, user, 'order_qap_checkpoints', cp.id, `checkpoint ${cp.sl} call`, { callId: cp.callId, callStatus: cp.callStatus, callDate: ymd(cp.callDate) }, { callId: call.id, callNo: call.callNo, callStatus: status, callDate: ymd(call.callDate) });
}
