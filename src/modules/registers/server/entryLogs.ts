import 'server-only';
import { prisma } from '@/lib/prisma';
import type { EntryLogRow } from '@/lib/ui/entryLog';
import { kantaTextsByRef } from '@/modules/factory/server/kantaSlips';

// Galvanising out / in, job work and inspection logs (user 05-12-2026) in the same columns as the production log.

/** Mark → section / length / unit weight from the order's latest BOM (for logs that carry only the mark). */
async function bomMarks(orderIds: number[]) {
  if (!orderIds.length) return new Map<string, { section: string | null; lengthMm: number | null; unit: number | null }>();
  const ups = await prisma.$queryRaw<{ o: number; id: number }[]>`SELECT DISTINCT ON (order_id) order_id AS o, id FROM bom_uploads ORDER BY order_id, id DESC`;
  const want = ups.filter((u) => orderIds.includes(u.o));
  const pcs = await prisma.bomPiece.findMany({ where: { uploadId: { in: want.map((u) => u.id) } }, select: { uploadId: true, markNo: true, section: true, lengthMm: true, unitWtKg: true } });
  const oOf = new Map(want.map((u) => [u.id, u.o]));
  const m = new Map<string, { section: string | null; lengthMm: number | null; unit: number | null }>();
  for (const p of pcs) if (p.markNo) m.set(`${oOf.get(p.uploadId)}|${p.markNo.trim().toUpperCase()}`, { section: p.section, lengthMm: p.lengthMm ? Number(p.lengthMm) : null, unit: p.unitWtKg ? Number(p.unitWtKg) : null });
  return m;
}

export async function galvLog(limit = 500): Promise<EntryLogRow[]> {
  const ls = await prisma.galvChallanLine.findMany({ orderBy: { id: 'desc' }, take: limit, select: { id: true, challanId: true, markNo: true, pieces: true, challan: { select: { challanNo: true, direction: true, challanDate: true, createdAt: true, createdByName: true, jobWorker: true, orderId: true, order: { select: { poNumber: true } } } } } });
  const B = await bomMarks([...new Set(ls.map((l) => l.challan.orderId))]);
  // Rule 218: the challan's kanta slips (empty / loaded vehicle) with every line of it.
  const K = await kantaTextsByRef('GALV_CHALLAN', [...new Set(ls.map((l) => l.challanId))]);
  return ls.map((l) => {
    const b = B.get(`${l.challan.orderId}|${(l.markNo ?? '').trim().toUpperCase()}`);
    return {
      id: `GL-${l.id}`,
      at: l.challan.createdAt.toISOString(),
      by: l.challan.createdByName,
      orderId: l.challan.orderId,
      order: l.challan.order.poNumber,
      section: b?.section ?? null,
      lengthMm: b?.lengthMm ?? null,
      mark: l.markNo,
      partCode: null,
      stage: l.challan.direction === 'OUT' ? 'Galvanising OUT' : 'Galvanising IN',
      pcs: l.pieces,
      kg: b?.unit ? Math.round(l.pieces * b.unit * 1000) / 1000 : null,
      cardNo: l.challan.challanNo,
      mappedTo: b ? `${l.challan.order.poNumber} · mark ${l.markNo}` : null,
      remark: [l.challan.jobWorker, l.challan.challanDate.toISOString().slice(0, 10)].filter(Boolean).join(' · '),
      kanta: K.get(l.challanId) ?? null,
      status: b ? ('MAPPED' as const) : ('TO_BE_MAPPED' as const),
    };
  });
}

export async function jobWorkLog(limit = 500): Promise<EntryLogRow[]> {
  const ls = await prisma.outsideChallanLine.findMany({ orderBy: { id: 'desc' }, take: limit, select: { id: true, challanId: true, qty: true, weightKg: true, sectionLabel: true, lengthMm: true, qtyRejected: true, checkOk: true, checkNote: true, challan: { select: { challanNo: true, direction: true, createdAt: true, createdByName: true, partyName: true } }, card: { select: { cardNo: true, orderId: true, poNumber: true, markNo: true, process: true, sectionLabel: true, cutLengthMm: true, unitWtKg: true } } } });
  const K = await kantaTextsByRef('OUTSIDE_CHALLAN', [...new Set(ls.map((l) => l.challanId))]);
  return ls.map((l) => ({
    id: `JW-${l.id}`,
    at: l.challan.createdAt.toISOString(),
    by: l.challan.createdByName,
    orderId: l.card?.orderId ?? null,
    order: l.card?.poNumber ?? null,
    section: l.sectionLabel ?? l.card?.sectionLabel ?? null,
    lengthMm: l.lengthMm ?? l.card?.cutLengthMm ?? null,
    mark: l.card?.markNo ?? null,
    partCode: null,
    stage: `Job work ${l.challan.direction === 'OUT' ? 'OUT' : 'IN'}${l.card?.process ? ` – ${l.card.process}` : ''}`,
    pcs: l.qty,
    kg: l.weightKg !== null ? Number(l.weightKg) : l.card?.unitWtKg ? Math.round(l.qty * Number(l.card.unitWtKg) * 1000) / 1000 : null,
    cardNo: `${l.challan.challanNo}${l.card ? ` / ${l.card.cardNo}` : ''}`,
    mappedTo: l.card ? `${l.card.poNumber} · mark ${l.card.markNo}` : null,
    remark: [l.challan.partyName, l.qtyRejected ? `${l.qtyRejected} rejected` : null, l.checkOk === true ? 'check OK' : l.checkOk === false ? 'check not OK' : null, l.checkNote].filter(Boolean).join(' · ') || null,
    kanta: K.get(l.challanId) ?? null,
    status: l.card ? ('MAPPED' as const) : ('TO_BE_MAPPED' as const),
  }));
}

export async function inspectionLog(limit = 500): Promise<EntryLogRow[]> {
  const ls = await prisma.inspectionCallLine.findMany({ orderBy: { id: 'desc' }, take: limit, select: { id: true, markNo: true, section: true, lengthMm: true, unitWtKg: true, inspQty: true, inspKg: true, acceptedQty: true, reworkQty: true, reworkReason: true, call: { select: { callNo: true, status: true, createdAt: true, createdByName: true, inspector: true, orderId: true, order: { select: { poNumber: true } } } } } });
  return ls.map((l) => ({
    id: `IC-${l.id}`,
    at: l.call.createdAt.toISOString(),
    by: l.call.createdByName,
    orderId: l.call.orderId,
    order: l.call.order.poNumber,
    section: l.section,
    lengthMm: l.lengthMm !== null && l.lengthMm !== undefined ? Number(l.lengthMm) : null,
    mark: l.markNo,
    partCode: null,
    stage: `Inspection (${String(l.call.status).toLowerCase()})`,
    pcs: Number(l.inspQty ?? 0),
    kg: l.inspKg !== null && l.inspKg !== undefined ? Number(l.inspKg) : l.unitWtKg ? Math.round(Number(l.inspQty ?? 0) * Number(l.unitWtKg) * 1000) / 1000 : null,
    cardNo: l.call.callNo,
    mappedTo: `${l.call.order.poNumber} · mark ${l.markNo}`,
    remark: [l.call.inspector, l.acceptedQty !== null && l.acceptedQty !== undefined ? `${l.acceptedQty} accepted` : null, l.reworkQty ? `${l.reworkQty} rework${l.reworkReason ? ` – ${l.reworkReason}` : ''}` : null].filter(Boolean).join(' · ') || null,
    status: l.markNo ? ('MAPPED' as const) : ('TO_BE_MAPPED' as const),
  }));
}
