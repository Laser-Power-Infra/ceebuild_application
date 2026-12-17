import 'server-only';
import { prisma } from '@/lib/prisma';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { HOLD_TAG } from '@/lib/factory/readyParts';
import { settleChosen } from '@/lib/stores/holdOff';
import { openNeeds } from '@/modules/production/server/openNeed';
import { applyAllocation } from '@/modules/satya/server/openStock';

// Puja 17-12-2026 ("in sabko hold se hatao"): the three kinds of rows the Stock page listed as "On hold" are settled –
// allocations #10–13 and #17–20 (cut pieces chosen for an order since 10-12), the 65x65x6 bars "not as per drawing",
// and the GALV sheet rows without a length. Nothing is deleted; every change is in edit_logs.

const ALLOCATIONS = [10, 11, 12, 13, 17, 18, 19, 20];

async function chosenPieces(by: AuthUser): Promise<string[]> {
  const rows = await prisma.stockAllocation.findMany({ where: { id: { in: ALLOCATIONS }, status: 'PENDING', sourceKind: 'CUT_PIECE' }, orderBy: { id: 'asc' } });
  if (!rows.length) return ['chosen pieces: none waiting any more'];
  const reqIds = [...new Set(rows.map((r) => r.approvalRequestId).filter((x): x is number => !!x))];
  // Open need without these requests; pieces on an indent not yet received may come from stock instead.
  const { lines, notLive } = await openNeeds({ orderIds: [...new Set(rows.map((r) => r.orderId))], excludeRequestIds: reqIds, replaceIndent: true });
  const { toOrder, toFree } = settleChosen(
    rows.map((r) => ({ id: r.id, orderId: r.orderId, markNo: r.markNo, bomPieceId: r.bomPieceId, sourceMm: r.sourceLengthMm, needMm: r.cutLengthMm, pcs: r.pcs })),
    lines.filter((l) => l.bomPieceId).map((l) => ({ orderId: l.orderId, bomPieceId: l.bomPieceId!, markNo: l.markNo, lengthMm: l.lengthMm, open: l.need.open + l.need.inProcess })),
  );
  const out: string[] = [];
  for (const orderId of new Set(toOrder.map((r) => r.orderId))) {
    const ids = toOrder.filter((r) => r.orderId === orderId).map((r) => r.id);
    out.push(`WO-${orderId}: ${await applyAllocation(orderId, { allocationIds: ids }, 'Puja 17-12-2026: taken off hold, to the order', by)}`);
  }
  for (const r of toFree) {
    const u = await prisma.stockAllocation.updateMany({ where: { id: r.id, status: 'PENDING' }, data: { status: 'REJECTED', decidedAt: new Date() } });
    if (u.count) await prisma.editLog.create({ data: { tableName: 'stock_allocations', recordId: r.id, fieldName: 'status', oldValue: 'PENDING', newValue: `REJECTED: piece free again – ${r.why}`, ...auditUser(by) } });
    out.push(`WO-${r.orderId} ${r.markNo} ${r.pcs} pcs free again: ${r.why}`);
  }
  for (const id of reqIds) {
    // A request with other lines still waiting stays open for them.
    if (await prisma.stockAllocation.count({ where: { approvalRequestId: id, status: 'PENDING' } })) continue;
    const ok = await prisma.stockAllocation.count({ where: { approvalRequestId: id, status: 'APPROVED' } });
    const status = ok ? 'APPROVED' : 'REJECTED';
    const u = await prisma.approvalRequest.updateMany({ where: { id, status: 'PENDING' }, data: { status, decidedByName: by.name, decidedAt: new Date(), remark: 'Puja 17-12-2026: taken off hold', result: out.join(' | ').slice(0, 1000) } });
    if (!u.count) continue;
    await prisma.editLog.create({ data: { tableName: 'approval_requests', recordId: id, fieldName: 'status', oldValue: 'PENDING', newValue: `${status}: taken off hold (Puja 17-12-2026)`, ...auditUser(by) } });
    if (ok) {
      const { afterStockApproval } = await import('@/modules/production/server/stockPlanReduce');
      const plan = await afterStockApproval(id, { id: by.id, name: by.name }).catch(() => null);
      if (plan) out.push(`request #${id}: ${plan}`);
    }
  }
  if (notLive.length) out.push(`orders not live: ${notLive.map((o) => `WO-${o.orderId} ${o.why}`).join(', ')}`);
  return out;
}

async function notAsPerDrawing(by: AuthUser): Promise<string> {
  const rows = await prisma.rmStoreStock.findMany({ where: { active: true, qty: { gt: 0 }, notToCut: { contains: 'not as per drawing', mode: 'insensitive' } } });
  for (const r of rows) {
    const note = [r.note, `Was "${r.notToCut}" – free for use from 17-12-2026 (Puja)`].filter(Boolean).join(' | ').slice(0, 500);
    await prisma.$transaction([
      prisma.rmStoreStock.update({ where: { id: r.id }, data: { notToCut: null, note, updatedByName: by.name } }),
      prisma.editLog.create({ data: { tableName: 'rm_store_stock', recordId: r.id, fieldName: 'not_to_cut', oldValue: r.notToCut, newValue: null, ...auditUser(by) } }),
    ]);
  }
  return `bars free for use: ${rows.map((r) => `${r.section} ${r.lengthMm} mm x ${r.qty}`).join(', ') || 'none'}`;
}

async function toMeasure(by: AuthUser): Promise<string> {
  const rows = await prisma.cutPieceStock.findMany({ where: { active: true, lengthMm: { lte: 0 }, note: { contains: HOLD_TAG } }, select: { id: true, note: true, pcs: true } });
  await prisma.$transaction(
    rows.flatMap((r) => {
      const note = r.note!.replaceAll(HOLD_TAG, '[TO MEASURE]');
      return [prisma.cutPieceStock.update({ where: { id: r.id }, data: { note } }), prisma.editLog.create({ data: { tableName: 'cut_piece_stock', recordId: r.id, fieldName: 'note', oldValue: r.note, newValue: note, ...auditUser(by) } })];
    }),
  );
  return `galvanised pieces without a length, now free "to be measured": ${rows.length} rows, ${rows.reduce((s, r) => s + r.pcs, 0)} pcs`;
}

export async function stockHoldOff(by: AuthUser): Promise<string[]> {
  const out: string[] = [];
  for (const step of [chosenPieces, notAsPerDrawing, toMeasure]) out.push(...[await step(by).catch((e: unknown) => `NOT done (${step.name}) – ${e instanceof Error ? e.message : String(e)}`.slice(0, 400))].flat());
  return out;
}
