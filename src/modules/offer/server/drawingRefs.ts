import 'server-only';
import { prisma } from '@/lib/prisma';
import { drawingKey } from '@/lib/drawingmap/mapping';
import { drawingRefLabel } from '@/lib/drawings/drawingRef';
import { ourDrawingsByClientNo } from '@/modules/drawingmap/server/drawingRefs';

// Drawing no. printed on each offer line (Puja 09-12-2026): the client's approved drawing of the item (library drawing
// of its BOM, else the enquiry drawing no. read for the BOM) with OUR drawing in brackets – our part drawing sheets of
// the docket's order when the order exists, else our drawing set proposed for the item. No drawing of ours = the
// client's no. alone; no client no. = ours alone. Never breaks the offer (any failure = no drawing printed).

/** Printed drawing ref per item id ('' entries left out). */
export async function offerDrawingRefs(docketId: number, itemIds: number[]): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  if (!itemIds.length) return out;
  try {
    const [applied, boms, sets, order] = await Promise.all([
      prisma.itemCosting.findMany({ where: { itemId: { in: itemIds }, applied: true }, orderBy: { id: 'desc' }, select: { itemId: true, bomId: true } }),
      prisma.itemBom.findMany({ where: { itemId: { in: itemIds } }, orderBy: { id: 'desc' }, select: { id: true, itemId: true, source: true, drawingRef: true, drawing: { select: { drawingNo: true } } } }),
      prisma.fabDrawingSet.findMany({ where: { itemId: { in: itemIds }, status: { not: 'SUPERSEDED' } }, orderBy: { id: 'desc' }, select: { itemId: true, drawingNo: true } }),
      prisma.order.findFirst({ where: { docketId, cancelStatus: null }, orderBy: { id: 'desc' }, select: { id: true } }),
    ]);
    const byOrder = order ? await ourDrawingsByClientNo(order.id) : new Map<string, string>();
    for (const id of itemIds) {
      // The BOM the price comes from (applied costing), else the item's latest BOM.
      const bomId = applied.find((c) => c.itemId === id)?.bomId;
      const bom = boms.find((b) => b.id === bomId) ?? boms.find((b) => b.itemId === id);
      const client = bom?.drawing?.drawingNo?.trim() || (bom?.source === 'ENQUIRY_DRAWING' ? bom.drawingRef?.trim() : null) || null;
      const ours = (client ? byOrder.get(drawingKey(client)) : null) ?? sets.find((s) => s.itemId === id)?.drawingNo ?? null;
      const label = drawingRefLabel(client, ours);
      if (label) out.set(id, label);
    }
  } catch (e) {
    console.error('[offer] drawing refs', docketId, e);
  }
  return out;
}
