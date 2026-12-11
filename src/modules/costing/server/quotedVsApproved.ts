import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { familyOf, pickRate, type RateRow } from '@/lib/costing/calc';
import { compareQuotedApproved, type ApprovedPiece, type CompareResult, type QuotedLine } from '@/lib/quotedVsApproved';
import { allRates } from './master';

// Quoted vs approved drawing (Puja 30-11, P2). The quoted side is the docket item BOM behind the
// applied costing (else the latest confirmed / latest BOM) of the items on the PO; the approved side is
// the order's latest BOM that is not the quotation copy (client BOM from the approved drawing, or the
// drawing-capture BOM released by production). Results are kept in quote_drawing_checks for the
// Control Tower flags ("Scope difference" / "Price difference").

const dec = (d: Prisma.Decimal | null) => (d === null ? null : d.toNumber());
const ymd = (d: Date) => d.toISOString().slice(0, 10);

export interface QuotedBomRef {
  itemBomId: number;
  itemId: number;
  itemName: string | null;
  drawingRef: string | null;
  status: string;
  costingId: number | null;
  ratePerKg: number | null;
  rateBasis: string | null;
  quoteDate: string | null;
}

export interface QuoteCheckView {
  orderId: number;
  /** READY = compared; NO_QUOTED_BOM = no item BOM behind the offer; NO_APPROVED_BOM = only the quotation copy so far. */
  state: 'READY' | 'NO_QUOTED_BOM' | 'NO_APPROVED_BOM';
  message: string | null;
  quoted: QuotedBomRef[];
  approved: { uploadId: number; fileName: string; source: string | null; status: string; createdAt: string } | null;
  result: CompareResult | null;
  computedAt: string;
}

/** RM rate Rs/kg of a section on a date: the size's own rate, else its family rate (Costing Master). */
function rmRateOf(rates: RateRow[], key: string, date: string): number | null {
  const size = pickRate(rates, 'RM_RATE', key, date, false);
  if (size) return size.value;
  const fam = familyOf(key);
  const f = fam ? pickRate(rates, 'RM_RATE', fam, date, false) : null;
  return f ? f.value : null;
}

export async function compareOrder(orderId: number): Promise<QuoteCheckView> {
  const now = new Date().toISOString();
  const order = await prisma.order.findUnique({ where: { id: orderId }, select: { id: true, docketId: true, poLines: { select: { quotedItemId: true, quotedRate: true, unit: true } } } });
  if (!order) throw new Error('Order not found');
  const uploads = await prisma.bomUpload.findMany({ where: { orderId }, orderBy: { id: 'desc' }, select: { id: true, fileName: true, source: true, status: true, createdAt: true, columnMap: true } });

  // Items on the PO: matched PO lines, else the item BOMs copied as the quotation BOM, else the docket's items.
  let itemIds = [...new Set(order.poLines.map((l) => l.quotedItemId).filter((x): x is number => !!x))];
  const quoteCopy = uploads.find((u) => u.source === 'QUOTATION');
  const copiedBomIds = ((quoteCopy?.columnMap as { itemBomIds?: unknown } | null)?.itemBomIds ?? []) as number[];
  if (!itemIds.length && copiedBomIds.length) itemIds = (await prisma.itemBom.findMany({ where: { id: { in: copiedBomIds } }, select: { itemId: true } })).map((b) => b.itemId);
  const docketBoms = await prisma.itemBom.findMany({
    where: itemIds.length ? { itemId: { in: itemIds } } : { docketId: order.docketId },
    orderBy: { id: 'desc' },
    select: { id: true, itemId: true, status: true, drawingRef: true },
  });
  const costings = docketBoms.length
    ? await prisma.itemCosting.findMany({ where: { itemId: { in: [...new Set(docketBoms.map((b) => b.itemId))] } }, orderBy: { id: 'desc' }, select: { id: true, bomId: true, itemId: true, applied: true, sellPerKg: true, sets: true, quoteDate: true } })
    : [];
  const items = await prisma.itemTable.findMany({ where: { id: { in: [...new Set(docketBoms.map((b) => b.itemId))] } }, select: { id: true, itemNameParty: true, ourItemName: true } });

  // The BOM behind the price: the applied costing's BOM, else the latest confirmed, else the latest.
  const chosen: { bom: (typeof docketBoms)[number]; costing: (typeof costings)[number] | null }[] = [];
  for (const itemId of [...new Set(docketBoms.map((b) => b.itemId))]) {
    const applied = costings.find((c) => c.itemId === itemId && c.applied);
    const mine = docketBoms.filter((b) => b.itemId === itemId);
    const bom = (applied && mine.find((b) => b.id === applied.bomId)) || mine.find((b) => b.status === 'CONFIRMED') || mine[0];
    const costing = applied && applied.bomId === bom.id ? applied : (costings.find((c) => c.bomId === bom.id) ?? null);
    chosen.push({ bom, costing });
  }
  const poRate = (itemId: number) => {
    const l = order.poLines.find((x) => x.quotedItemId === itemId && x.quotedRate !== null);
    if (!l) return null;
    const u = String(l.unit ?? '').toUpperCase();
    return u === 'KG' ? l.quotedRate!.toNumber() : u === 'MT' ? l.quotedRate!.toNumber() / 1000 : null;
  };
  const quoted: QuotedBomRef[] = chosen.map(({ bom, costing }) => {
    const it = items.find((i) => i.id === bom.itemId);
    const fromCosting = costing ? costing.sellPerKg.toNumber() : null;
    const fromPo = fromCosting === null ? poRate(bom.itemId) : null;
    return {
      itemBomId: bom.id,
      itemId: bom.itemId,
      itemName: it?.ourItemName || it?.itemNameParty || null,
      drawingRef: bom.drawingRef,
      status: bom.status,
      costingId: costing?.id ?? null,
      ratePerKg: fromCosting ?? fromPo,
      rateBasis: fromCosting !== null ? `${costing!.applied ? 'applied' : 'saved'} costing #${costing!.id}` : fromPo !== null ? 'quoted rate on the PO line' : null,
      quoteDate: costing ? ymd(costing.quoteDate) : null,
    };
  });
  const base = { orderId, quoted, computedAt: now };
  if (!quoted.length) return { ...base, state: 'NO_QUOTED_BOM', message: 'No item BOM behind the offer (the items were quoted without a BOM).', approved: null, result: null };
  const ap = uploads.find((u) => u.source !== 'QUOTATION') ?? null;
  if (!ap) return { ...base, state: 'NO_APPROVED_BOM', message: 'No BOM from the approved drawing yet (only the quotation BOM copy). Upload the client BOM or release the drawing-capture BOM.', approved: null, result: null };

  const [lines, pieces, sections, rates] = await Promise.all([
    prisma.itemBomLine.findMany({ where: { bomId: { in: quoted.map((q) => q.itemBomId) }, category: 'STRUCTURE', scope: 'IN_SCOPE' }, orderBy: { rowNo: 'asc' }, include: { group: { select: { name: true, drawingNo: true, sets: true } } } }),
    prisma.bomPiece.findMany({ where: { uploadId: ap.id, scopeRemoved: false, clientSupply: false }, orderBy: { rowNo: 'asc' } }),
    prisma.sectionMaster.findMany({ select: { sectionKey: true, kgPerM: true } }),
    allRates(),
  ]);
  const bomRefs = await prisma.itemBom.findMany({ where: { id: { in: quoted.map((q) => q.itemBomId) } }, select: { id: true, drawingRef: true, drawing: { select: { drawingNo: true } }, _count: { select: { groups: true } } } });
  const quotedLines: QuotedLine[] = lines.map((l) => {
    const b = bomRefs.find((x) => x.id === l.bomId)!;
    const c = chosen.find((x) => x.bom.id === l.bomId)?.costing ?? null;
    const single = b._count.groups <= 1;
    return {
      itemBomId: l.bomId,
      structure: l.group?.name ?? null,
      drawingNo: l.group?.drawingNo ?? b.drawing?.drawingNo ?? b.drawingRef,
      markNo: l.markNo,
      description: l.description,
      section: l.section,
      sectionKey: l.sectionKey,
      lengthMm: l.lengthMm,
      qtyPerSet: dec(l.qtyPerSet),
      kgPerM: dec(l.kgPerM),
      unitWtKg: dec(l.unitWtKg),
      sets: l.group?.sets ? l.group.sets.toNumber() : single && c ? c.sets.toNumber() : null,
    };
  });
  const approved: ApprovedPiece[] = pieces.map((p) => {
    const raw = (p.raw ?? {}) as Record<string, unknown>;
    const hint = raw.Drawing ?? raw.drawing ?? raw['Drawing No'] ?? raw.drawingNo;
    return {
      id: p.id,
      markNo: p.markNo,
      drawingHint: typeof hint === 'string' ? hint : null,
      description: p.description,
      section: p.section,
      sectionKey: p.sectionKey,
      lengthMm: p.lengthMm,
      qtyPerSet: dec(p.qtyPerSet),
      sets: dec(p.sets),
      totalQty: dec(p.totalQty),
      kgPerM: dec(p.kgPerM),
      unitWtKg: dec(p.unitWtKg),
    };
  });
  const date = quoted.map((q) => q.quoteDate).find(Boolean) ?? ymd(new Date());
  const keys = [...new Set([...quotedLines, ...approved].map((l) => l.sectionKey).filter((k): k is string => !!k))];
  const result = compareQuotedApproved({
    quoted: quotedLines,
    approved,
    sectionKgm: Object.fromEntries(sections.map((s) => [s.sectionKey, s.kgPerM.toNumber()])),
    quotedRatePerKg: Object.fromEntries(quoted.map((q) => [q.itemBomId, q.ratePerKg])),
    rmRate: Object.fromEntries(keys.map((k) => [k, rmRateOf(rates, k, date)])),
  });
  return { ...base, state: 'READY', message: null, approved: { uploadId: ap.id, fileName: ap.fileName, source: ap.source, status: ap.status, createdAt: ap.createdAt.toISOString() }, result };
}

/**
 * Compare and keep the result (quote_drawing_checks) for the Control Tower flags. Written only when the
 * outcome changes; a change of the flags is logged in edit_logs.
 */
export async function refreshQuoteCheck(orderId: number): Promise<QuoteCheckView> {
  const v = await compareOrder(orderId);
  const prev = await prisma.quoteDrawingCheck.findUnique({ where: { orderId } });
  if (v.state !== 'READY' || !v.result) {
    if (prev) {
      await prisma.$transaction([
        prisma.quoteDrawingCheck.delete({ where: { orderId } }),
        prisma.editLog.create({ data: { tableName: 'quote_drawing_checks', recordId: prev.id, fieldName: 'DELETED', oldValue: prev.summary, newValue: v.message, userName: 'system' } }),
      ]);
    }
    return v;
  }
  const r = v.result;
  const data = {
    approvedUploadId: v.approved?.uploadId ?? null,
    itemBomIds: v.quoted.map((q) => q.itemBomId) as Prisma.InputJsonValue,
    scopeDiff: r.scopeDifference,
    priceDiff: r.priceDifference,
    deltaKg: r.deltaKg,
    priceImpactRs: r.priceImpactRs,
    summary: r.summary.slice(0, 1000),
    result: { counts: r.counts, byDrawing: r.byDrawing, deltaKg: r.deltaKg, priceImpactRs: r.priceImpactRs, weightImpactRs: r.weightImpactRs, sectionRateImpactRs: r.sectionRateImpactRs, unpriced: r.unpriced } as unknown as Prisma.InputJsonValue,
  };
  const changed =
    !prev ||
    prev.approvedUploadId !== data.approvedUploadId ||
    prev.scopeDiff !== data.scopeDiff ||
    prev.priceDiff !== data.priceDiff ||
    prev.summary !== data.summary ||
    (dec(prev.priceImpactRs) ?? 0) !== data.priceImpactRs ||
    JSON.stringify(prev.itemBomIds) !== JSON.stringify(data.itemBomIds);
  if (changed) {
    const row = await prisma.quoteDrawingCheck.upsert({ where: { orderId }, create: { orderId, ...data }, update: { ...data, computedAt: new Date() } });
    if (!prev || prev.scopeDiff !== data.scopeDiff || prev.priceDiff !== data.priceDiff || prev.summary !== data.summary || (dec(prev.priceImpactRs) ?? 0) !== data.priceImpactRs)
      await prisma.editLog.create({
        data: {
          tableName: 'quote_drawing_checks',
          recordId: row.id,
          fieldName: prev ? 'RESULT' : 'ALL_FIELDS',
          oldValue: prev ? JSON.stringify({ scopeDiff: prev.scopeDiff, priceDiff: prev.priceDiff, summary: prev.summary, priceImpactRs: dec(prev.priceImpactRs) }) : 'NONE (New Record)',
          newValue: JSON.stringify({ orderId, scopeDiff: data.scopeDiff, priceDiff: data.priceDiff, summary: data.summary, priceImpactRs: data.priceImpactRs, deltaKg: data.deltaKg }),
          userName: 'system',
        },
      });
  }
  return v;
}

/** Orders with both a quoted item BOM and an order BOM (other than the quotation copy). */
export async function ordersToCheck(): Promise<number[]> {
  const rows = await prisma.$queryRaw<{ id: number }[]>`
    SELECT o.id FROM orders o
    WHERE o.cancel_status IS NULL
      AND EXISTS (SELECT 1 FROM bom_uploads u WHERE u.order_id = o.id AND coalesce(u.source, '') <> 'QUOTATION')
      AND (EXISTS (SELECT 1 FROM item_boms b WHERE b.docket_id = o.docket_id)
        OR EXISTS (SELECT 1 FROM order_po_lines l JOIN item_boms b ON b.item_id = l.quoted_item_id WHERE l.order_id = o.id))
    ORDER BY o.id`;
  return rows.map((r) => r.id);
}

/** Refresh every order that can be compared (Control Tower load, script). Errors per order are skipped. */
export async function refreshAllQuoteChecks(): Promise<QuoteCheckView[]> {
  const ids = await ordersToCheck();
  const out: QuoteCheckView[] = [];
  for (const id of ids) {
    try {
      out.push(await refreshQuoteCheck(id));
    } catch (e) {
      console.error('quote check', id, e);
    }
  }
  // Rows of orders no longer comparable (e.g. BOM deleted) are removed.
  await prisma.quoteDrawingCheck.deleteMany({ where: { orderId: { notIn: ids.length ? ids : [0] } } });
  return out;
}
