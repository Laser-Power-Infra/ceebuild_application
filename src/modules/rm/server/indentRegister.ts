import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { HOLD_STATUS } from '@/modules/orders/columns';
import { indentDetailsByOrder } from './indents';
import { currentIndentIds, lotAudit, registerRows, sortRegister, type AuditFacts, type RegisterIndentIn, type RegisterRow } from '@/lib/rm/indentRegister';
import { boughtOutRow } from '@/lib/rm/boughtOut';
import { purchaseLines } from '@/modules/purchase/server/section';
import type { IndentDetail } from '../columns';

// RM indent register (Puja 11-12-2026): every line of every order's issued indent (+ issued supplementary indents; drafts
// never), lines met from stock and hold lines included – /planning/indent and Order › RM indent. Pure rules in
// src/lib/rm/indentRegister.ts. Read only: nothing is assigned or ordered from here; purchase lists are unchanged.
// Rows carry the indent no. and the internal order id only – never the party name, party PO no. or docket no.

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
const dmy = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10).split('-').reverse().join('-') : null);

/** Every line of the current indents; `orderId` = one order (its RM indent tab), else all live orders. */
export async function indentRegister(opts: { orderId?: number } = {}): Promise<RegisterRow[]> {
  const heads = await prisma.rmIndent.findMany({
    // Issued indents only (Puja 11-12-2026): a draft stays on the order's own RM Indent tab until it is issued.
    where: { status: 'ISSUED', ...(opts.orderId ? { orderId: opts.orderId } : { order: { cancelStatus: null } }) },
    select: { id: true, orderId: true, kind: true, status: true },
  });
  const keep = currentIndentIds(heads);
  const orderIds = [...new Set(heads.filter((h) => keep.includes(h.id)).map((h) => h.orderId))];
  if (!orderIds.length) return [];
  const [details, orders] = await Promise.all([
    indentDetailsByOrder(orderIds, false, { indentIds: keep }),
    prisma.order.findMany({ where: { id: { in: orderIds } }, select: { id: true, onHold: true, holdReason: true, holdSince: true, holdByName: true } }),
  ]);
  const inds = [...details.values()].flat().filter((d) => keep.includes(d.id));
  const [states, facts] = await Promise.all([lineStates(inds.flatMap((d) => d.lines.map((l) => l.id))), auditFacts(inds)]);
  const holdOf = new Map(
    orders
      .filter((o) => o.onHold)
      .map((o) => [o.id, `${HOLD_STATUS}${o.holdReason?.trim() ? `: ${o.holdReason.trim()}` : ''}${o.holdByName || o.holdSince ? ` (${[o.holdByName, dmy(o.holdSince)].filter(Boolean).join(', ')})` : ''}`]),
  );
  const rows: RegisterRow[] = [];
  for (const d of inds) {
    const ind: RegisterIndentIn = {
      // Tracked by the indent no. only (Puja 11-12-2026): no party name / PO no. / docket no. leaves the server.
      orderId: d.orderId,
      indentId: d.id,
      indentNo: d.indentNo,
      kind: d.kind,
      status: d.status === 'ISSUED' ? 'ISSUED' : 'DRAFT',
      createdByName: d.createdByName,
      createdAt: d.createdAt,
      lines: d.lines.map((l) => {
        const s = states.get(l.id);
        return {
          id: l.id,
          sectionKey: l.sectionKey,
          sectionLabel: l.sectionLabel,
          barLengthMm: l.barLengthMm,
          lineType: l.lineType,
          forMark: l.forMark,
          piecesPerBar: l.piecesPerBar,
          bars: l.bars,
          bufferBars: l.bufferBars,
          wtKg: l.wtKg,
          ordered: l.ordered,
          orderedByName: l.orderedByName,
          orderedAt: l.orderedAt,
          status: l.status,
          receivedKg: l.receivedKg,
          marks: l.marks,
          deliveryDate: l.deliveryDate,
          lineHold: s?.hold ?? null,
          closed: s?.closed ?? null,
        };
      }),
      summaryRows: d.summary.sections.flatMap((s) => s.rows),
      orderHold: holdOf.get(d.orderId) ?? null,
    };
    rows.push(...registerRows(ind, (ref, i) => lotAudit(ref, i, facts)));
  }
  // Bought-out items of the order's BOM (Puja 17-12-2026) under its issued indent (the primary, else the latest supplementary), in nos.
  const headOf = new Map(inds.map((d) => [d.indentNo, d]));
  const bo = await purchaseLines({ includeClosed: true }).catch((e) => (console.error('[indent register] bought-outs', e), []));
  for (const l of bo) {
    const head = l.src === 'BO' && !l.superseded && l.status !== 'CANCELLED' && l.indentNo ? headOf.get(l.indentNo) : undefined;
    if (!head) continue;
    rows.push(boughtOutRow({ id: l.id, orderId: l.orderId, indentId: head.id, indentNo: head.indentNo, indentKind: head.kind, item: l.item, markNo: l.markNo, qty: l.qty, unit: l.qtyUnit, kg: l.kg, receivedQty: l.receivedQty, vendor: l.vendorName, poRef: l.tallyPo, deliveryDate: l.deliveryDate, closed: l.status === 'CLOSED' || l.status === 'SHORT_CLOSED', hold: holdOf.get(l.orderId) ?? null }));
  }
  // GMD physical stock against the open bought-out lines (Puja 21-12-2026), only on one order's register (read-only).
  const openBo = rows.filter((r) => r.boughtOut && r.qtyToBuy > 0);
  if (opts.orderId && openBo.length) {
    const { gmdStockFor } = await import('./gmdStock');
    const hits = await gmdStockFor(openBo.map((r) => r.sectionLabel)).catch(() => new Map());
    for (const r of openBo) {
      const h = hits.get(r.sectionLabel);
      if (h !== undefined) r.gmdStock = h;
    }
  }
  return sortRegister(rows);
}

/** Purchase side of the lines: a pending close request / alternate size = hold; closed / short-closed = nothing more to come. */
async function lineStates(ids: number[]): Promise<Map<number, { hold: string | null; closed: string | null }>> {
  const out = new Map<number, { hold: string | null; closed: string | null }>();
  if (!ids.length) return out;
  try {
    const st = await prisma.purchaseLineState.findMany({ where: { src: 'RM', lineId: { in: ids } }, select: { lineId: true, purchaseStatus: true, closeReqStatus: true, altStatus: true } });
    for (const s of st) {
      const hold = s.closeReqStatus ? `Close request: ${s.closeReqStatus}` : s.altStatus === 'PROPOSED' ? 'Alternate size awaiting approval' : null;
      const closed = s.purchaseStatus === 'CLOSED' || s.purchaseStatus === 'SHORT_CLOSED' ? s.purchaseStatus : null;
      out.set(s.lineId, { hold, closed });
    }
  } catch {
    // Purchase section tables not migrated yet: no purchase-side state.
  }
  return out;
}

/** Audit trail of the stock lots on the indents: approved allocations, store rows + their edit_logs, lot allocation rows. */
async function auditFacts(inds: IndentDetail[]): Promise<AuditFacts> {
  const refs = inds.flatMap((d) => d.summary.sections.flatMap((s) => s.rows.flatMap((r) => (r.lineIds.length ? [] : r.stockRefs))));
  const orderIds = [...new Set(inds.map((d) => d.orderId))];
  const storeIds = [...new Set(refs.flatMap((r) => (r.kind === 'STORE' && r.stockId ? [r.stockId] : [])))];
  const lotIds = [...new Set(refs.flatMap((r) => (r.kind === 'RECEIVED' && r.lotId ? [r.lotId] : [])))];
  const [storeRows, allocs] = await Promise.all([
    storeIds.length ? prisma.rmStoreStock.findMany({ where: { id: { in: storeIds } }, select: { id: true, note: true, reservedIndentNo: true, createdByName: true, createdAt: true } }) : [],
    orderIds.length
      ? prisma.stockAllocation.findMany({
          where: { orderId: { in: orderIds }, status: 'APPROVED' },
          select: { orderId: true, sourceKind: true, sourceId: true, reservedStockId: true, markNo: true, cutLengthMm: true, createdByName: true, createdAt: true, decidedAt: true, approvalRequestId: true },
        })
      : [],
  ]);
  const parents = storeRows.flatMap((r) => {
    const p = Number(/Assigned from stock row #(\d+)/i.exec(r.note ?? '')?.[1]);
    return p > 0 ? [p] : [];
  });
  const logIds = [...new Set([...storeIds, ...parents])];
  const reqIds = [...new Set(allocs.flatMap((a) => (a.approvalRequestId ? [a.approvalRequestId] : [])))];
  const [logs, reqs, shares] = await Promise.all([
    logIds.length ? prisma.editLog.findMany({ where: { tableName: 'rm_store_stock', recordId: { in: logIds } }, select: { recordId: true, newValue: true, userName: true, createdAt: true } }) : [],
    reqIds.length ? prisma.approvalRequest.findMany({ where: { id: { in: reqIds } }, select: { id: true, decidedByName: true, decidedAt: true } }) : [],
    lotShares(lotIds, orderIds),
  ]);
  const reqOf = new Map(reqs.map((r) => [r.id, r]));
  return {
    storeRows: storeRows.map((r) => ({ id: r.id, note: r.note, reservedIndentNo: r.reservedIndentNo, createdByName: r.createdByName, createdAt: iso(r.createdAt) })),
    storeLogs: logs.map((l) => ({ recordId: l.recordId, newValue: l.newValue, userName: l.userName, createdAt: l.createdAt.toISOString() })),
    allocations: allocs.map((a) => {
      const q = a.approvalRequestId ? reqOf.get(a.approvalRequestId) : undefined;
      return {
        orderId: a.orderId,
        sourceKind: a.sourceKind,
        sourceId: a.sourceId,
        reservedStockId: a.reservedStockId,
        markNo: a.markNo,
        cutLengthMm: a.cutLengthMm,
        by: q?.decidedByName ?? a.createdByName,
        at: iso(q?.decidedAt ?? a.decidedAt ?? a.createdAt),
      };
    }),
    lotShares: shares,
  };
}

/** Active lot allocation rows of the received lots on the orders (rm_lot_allocations; none before its migration). */
async function lotShares(lotIds: number[], orderIds: number[]): Promise<AuditFacts['lotShares']> {
  if (!lotIds.length || !orderIds.length) return [];
  try {
    const rows = await prisma.$queryRaw<{ lot_id: number; order_id: number | null; basis: string; reason: string | null; created_by_name: string | null; created_at: Date | null }[]>(Prisma.sql`
      SELECT lot_id, order_id, basis, reason, created_by_name, created_at FROM rm_lot_allocations
      WHERE active AND lot_id IN (${Prisma.join(lotIds)}) AND order_id IN (${Prisma.join(orderIds)})`);
    return rows.map((r) => ({ lotId: r.lot_id, orderId: r.order_id, basis: r.basis, reason: r.reason, createdByName: r.created_by_name, createdAt: iso(r.created_at) }));
  } catch {
    return [];
  }
}
