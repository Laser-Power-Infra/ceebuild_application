import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { splitRelease } from '@/lib/exceptions/rules';
import { createApprovalRequest } from '@/modules/approvalRequests/server';

// Supply hold (DISCLAIMER lines, management 11-12-2026): the order's Holds tab records the client's confirmation
// (upload or linked mail thread) with the lines and qty released -> SUPPLY_RELEASE approval (HO = Admin). Approve:
// a whole line goes back to supply (as confirmSupply did); part of a line is split into a released line (back in
// supply) and a held line (the rest) – every reader of supply_hold (indent, stock, inspection, dispatch) stays as is.

const num = (d: Prisma.Decimal | null | undefined) => (d === null || d === undefined ? null : d.toNumber());
const txt = (v: unknown, max = 300) => String(v ?? '').trim().slice(0, max);

export interface HoldLine {
  pieceId: number;
  markNo: string | null;
  partNo: string | null;
  description: string | null;
  section: string | null;
  totalQty: number;
  totalWtKg: number | null;
  reason: string | null;
  /** Qty in a pending release request. */
  requested: number;
}

export async function orderHolds(orderId: number) {
  const [pieces, threads, reqs] = await Promise.all([
    prisma.bomPiece.findMany({ where: { orderId, supplyHold: true }, orderBy: [{ markNo: 'asc' }, { id: 'asc' }], select: { id: true, markNo: true, partNo: true, description: true, section: true, totalQty: true, totalWtKg: true, supplyHoldReason: true } }),
    prisma.orderMailThread.findMany({ where: { orderId, removed: false }, orderBy: { id: 'desc' }, take: 50, select: { threadId: true, subject: true } }),
    prisma.approvalRequest.findMany({ where: { type: 'SUPPLY_RELEASE', orderId }, orderBy: { id: 'desc' }, take: 50 }),
  ]);
  const pendingQty = new Map<number, number>();
  for (const r of reqs.filter((x) => x.status === 'PENDING' || x.status === 'APPLYING')) {
    for (const l of ((r.payload as { lines?: { pieceId: number; qty: number }[] })?.lines ?? [])) pendingQty.set(Number(l.pieceId), (pendingQty.get(Number(l.pieceId)) ?? 0) + Number(l.qty));
  }
  return {
    lines: pieces.map((p): HoldLine => ({ pieceId: p.id, markNo: p.markNo, partNo: p.partNo, description: p.description, section: p.section, totalQty: num(p.totalQty) ?? 0, totalWtKg: num(p.totalWtKg), reason: p.supplyHoldReason, requested: pendingQty.get(p.id) ?? 0 })),
    threads: threads.map((t) => ({ threadId: t.threadId, subject: t.subject ?? t.threadId })),
    requests: reqs.map((r) => ({ id: r.id, status: r.status, summary: r.summary ?? '', reason: r.reason, by: r.requestedByName, at: r.requestedAt.toISOString(), decidedBy: r.decidedByName, remark: r.remark, result: r.result })),
  };
}

/** Office / factory: record the client's confirmation and the lines + qty released, for HO approval. */
export async function requestSupplyRelease(orderId: number, i: Record<string, unknown>, file: { key: string; name: string } | null, user: AuthUser) {
  const pick = Array.isArray(i.lines) ? (i.lines as Record<string, unknown>[]) : [];
  const ids = pick.map((l) => Number(l.pieceId)).filter((x) => x > 0);
  const pieces = ids.length ? await prisma.bomPiece.findMany({ where: { id: { in: ids }, orderId, supplyHold: true }, select: { id: true, markNo: true, totalQty: true } }) : [];
  const byId = new Map(pieces.map((p) => [p.id, p]));
  const lines = pick
    .filter((l) => Number(l.qty) > 0)
    .map((l) => {
      const p = byId.get(Number(l.pieceId));
      if (!p) throw new UserError('A picked line is not on hold on this order any more – reload the Holds tab.');
      const of = num(p.totalQty) ?? 0;
      if (Number(l.qty) > of + 1e-9) throw new UserError(`${p.markNo ?? `Line ${p.id}`}: ${l.qty} is more than the held qty ${of}.`);
      return { pieceId: p.id, markNo: p.markNo ?? `#${p.id}`, qty: Number(l.qty), of };
    });
  const thread = txt(i.mailThread, 200);
  if (thread && !(await prisma.orderMailThread.findFirst({ where: { orderId, threadId: thread, removed: false }, select: { id: true } }))) throw new UserError('Pick a mail thread of this order.');
  return createApprovalRequest(
    { type: 'SUPPLY_RELEASE', orderId, reason: txt(i.reason, 1000), payload: { lines, confirmRef: txt(i.confirmRef, 200), mailThread: thread, fileKey: file?.key ?? '', fileName: file?.name ?? '' } },
    user,
  );
}

/** Approve of SUPPLY_RELEASE: whole lines back in supply, part lines split (released / still held). */
export async function applySupplyRelease(orderId: number, p: Record<string, unknown>, remark: string, admin: AuthUser, requestId: number): Promise<string> {
  const lines = Array.isArray(p.lines) ? (p.lines as { pieceId: number; qty: number; markNo?: string }[]) : [];
  const ref = [txt(p.confirmRef, 120), txt(p.mailThread, 60) && `mail ${txt(p.mailThread, 60)}`, txt(p.fileName, 80) && `file ${txt(p.fileName, 80)}`, `request #${requestId}`].filter(Boolean).join(' · ').slice(0, 200);
  const done: string[] = [];
  await prisma.$transaction(async (tx) => {
    for (const l of lines) {
      const row = await tx.bomPiece.findUnique({ where: { id: Number(l.pieceId) } });
      if (!row || row.orderId !== orderId) throw new UserError(`Line #${l.pieceId} is not on this order.`);
      if (!row.supplyHold) throw new UserError(`${row.markNo ?? `Line #${row.id}`} is no longer on hold.`);
      const total = num(row.totalQty) ?? 0;
      const confirm = { supplyHold: false, supplyConfirmRef: ref, supplyConfirmedBy: admin.name, supplyConfirmedAt: new Date() };
      if (Number(l.qty) >= total - 1e-9) {
        await tx.bomPiece.update({ where: { id: row.id }, data: confirm });
        await tx.editLog.create({ data: { tableName: 'bom_pieces', recordId: row.id, fieldName: 'supply_hold', oldValue: `hold: ${row.supplyHoldReason ?? ''}`, newValue: `released (whole line ${total}): ${ref}; ${remark}`, ...auditUser(admin) } });
        done.push(`${row.markNo ?? row.id} ${total}`);
        continue;
      }
      const s = splitRelease({ totalQty: total, qtyPerSet: num(row.qtyPerSet), sets: num(row.sets), totalWtKg: num(row.totalWtKg) }, Number(l.qty));
      const { id: _id, raw, ...copy } = row;
      void _id;
      const rel = await tx.bomPiece.create({ data: { ...copy, raw: raw ?? Prisma.JsonNull, ...confirm, totalQty: s.released.totalQty, sets: s.released.sets, totalWtKg: s.released.totalWtKg, flagFractionalSets: copy.flagFractionalSets || (s.released.sets !== null && !Number.isInteger(s.released.sets)) } });
      await tx.bomPiece.update({ where: { id: row.id }, data: { totalQty: s.held!.totalQty, sets: s.held!.sets, totalWtKg: s.held!.totalWtKg } });
      await tx.editLog.create({ data: { tableName: 'bom_pieces', recordId: row.id, fieldName: 'supply_hold', oldValue: `hold ${total}`, newValue: `split: ${s.released.totalQty} released as line #${rel.id}, ${s.held!.totalQty} still on hold; ${ref}; ${remark}`, ...auditUser(admin) } });
      done.push(`${row.markNo ?? row.id} ${s.released.totalQty}/${total}`);
    }
  });
  return `Released for supply: ${done.join(', ')}.`;
}
