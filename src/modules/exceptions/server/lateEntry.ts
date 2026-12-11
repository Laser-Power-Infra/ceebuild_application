import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { ENTRY_MAX_BACK_DAYS } from '@/lib/planning/entryDetails';
import { LATE_ENTRY_TAG, lateEntryProblem } from '@/lib/exceptions/rules';
import { createApprovalRequest } from '@/modules/approvalRequests/server';
import { worksOrderNo } from '@/lib/orders/worksOrder';

// Back-entry older than 60 days (management 11-12-2026): the entry is sent as a LATE_ENTRY approval request with a
// reason and a proof document; Puja (Admin) approves -> it posts through the normal entry save (60-day limit lifted
// only there) with the remark "Late entry – request #n …". Legacy imports never come through here.

const istToday = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
const txt = (v: unknown, max = 300) => String(v ?? '').trim().slice(0, max);

/** Card lines of a card no. with the operations on the card (late-entry form pick list). */
export async function lateEntryLines(cardNo: string) {
  const c = txt(cardNo, 40).toUpperCase();
  if (!c) return null;
  const card = await prisma.planCard.findFirst({ where: { cardNo: c }, include: { lines: { orderBy: { id: 'asc' } }, ops: { orderBy: { sequence: 'asc' } } } });
  if (!card) return { cardNo: c, found: false as const, lines: [], ops: [] };
  return {
    cardNo: card.cardNo,
    found: true as const,
    // Rule 241 (Puja 11-12-2026): the factory form names the order by its works order no.
    lines: card.lines.map((l) => ({ id: l.id, label: `${worksOrderNo(l.orderId)} · ${l.markNo} · ${l.cutLengthMm} mm × ${l.plannedPcs}` })),
    ops: card.ops.map((o) => ({ operation: o.operation, machineId: o.machineId, machineCode: o.machineCode })),
  };
}

/** Factory: send the late entry for approval (proof already stored – its key is passed). */
export async function requestLateEntry(i: Record<string, unknown>, proof: { key: string; name: string }, user: AuthUser) {
  const problem = lateEntryProblem({ ...i, proofKey: proof.key }, istToday(), ENTRY_MAX_BACK_DAYS);
  if (problem) throw new UserError(problem);
  const cardLineId = Number(i.cardLineId);
  const line = Number.isSafeInteger(cardLineId) && cardLineId > 0 ? await prisma.planCardLine.findUnique({ where: { id: cardLineId }, include: { card: { include: { ops: true } } } }) : null;
  if (!line) throw new UserError('Pick the card line (order · mark).');
  const operation = txt(i.operation, 40).toUpperCase();
  const op = line.card.ops.find((o) => o.operation === operation);
  if (!op) throw new UserError(`${operation || 'The operation'} is not on card ${line.cardNo}.`);
  const machineId = Number(i.machineId) || op.machineId;
  if (!machineId) throw new UserError('Choose the machine.');
  const payload = {
    cardLineId,
    cardNo: line.cardNo,
    poNumber: line.poNumber,
    markNo: line.markNo,
    operation,
    machineId,
    qty: Number(i.qty),
    date: txt(i.date, 10),
    shift: txt(i.shift, 1).toUpperCase() || 'A',
    operatorName: txt(i.operatorName, 100),
    proofKind: txt(i.proofKind, 20),
    proofKey: proof.key,
    proofName: proof.name,
    requestedBy: user.name,
  };
  return createApprovalRequest({ type: 'LATE_ENTRY', orderId: line.orderId, reason: txt(i.reason, 1000), payload }, user);
}

/** Approve of a LATE_ENTRY request: books the entry as the normal save does, tagged "Late entry". */
export async function applyLateEntry(p: Record<string, unknown>, remark: string, admin: AuthUser, requestId: number): Promise<string> {
  const { saveEntry } = await import('@/modules/production/server/dailyPlan');
  const tag = `${LATE_ENTRY_TAG} – request #${requestId} by ${txt(p.requestedBy, 100) || '–'}, proof ${txt(p.proofKind, 20)} ${txt(p.proofName, 100)}; approved: ${remark}`.slice(0, 500);
  const r = await saveEntry(
    { cardLineId: p.cardLineId, machineId: p.machineId, operation: p.operation, qty: p.qty, date: p.date, shift: p.shift, operatorName: p.operatorName, remark: tag, confirmRepeat: true },
    admin,
    null,
    null,
    true,
  );
  return `${LATE_ENTRY_TAG} booked: ${txt(p.cardNo)} ${txt(p.markNo)} ${txt(p.operation)} ${txt(p.qty)} pcs on ${txt(p.date)} (entry #${r.entryId}).`;
}
