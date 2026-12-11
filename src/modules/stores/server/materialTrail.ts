import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { lotIdsInText } from '@/lib/registers/galvRmTrail';
import { markKey, parseTrailQuery, stageColumns, trailScope, TRAIL_BASIS_LABEL, type ScopeLine, type ScopeLot, type TrailBasis } from '@/lib/stores/materialTrail';
import { num, ymd } from './common';
import { parseWorksOrderNo } from '@/lib/orders/worksOrder';

/**
 * Material trail (backlog 3.2, Puja 08/09-12-2026): heat no. / RM lot / mark / PO -> RM receipt lot -> bars to orders
 * (rm_lot_allocations) -> cutting / stage entries (production_entry on production_card_line) -> galvanising challans ->
 * inspection call lines -> dispatches (packing lists). Reads only existing tables; a table not there gives an empty
 * part, never an error. Rules in src/lib/stores/materialTrail.ts.
 */

const sql = Prisma.sql;
const MAX_LOTS = 60;
const MAX_MARKS = 300;

export interface TrailMarkRow {
  orderId: number;
  poNumber: string;
  mark: string;
  basis: TrailBasis;
  basisLabel: string;
  section: string | null;
  cutLengthMm: number | null;
  cards: string[];
  made: Record<string, number>;
  firstDate: string | null;
  lastDate: string | null;
}

export async function materialTrail(q: string | null | undefined) {
  const query = parseTrailQuery(q);
  if (!query) return null;
  const like = { contains: query.text, mode: 'insensitive' as const };
  const notes: string[] = [];

  // 1. Orders by PO no. or works order no. (WO-29, rule 241), their allocated lots, then the lots (heat no. / lot id /
  // receipt / invoice / order).
  const woId = parseWorksOrderNo(query.text);
  const poOrders = await prisma.order.findMany({ where: { OR: [{ poNumber: like }, ...(woId ? [{ id: woId }] : [])] }, select: { id: true }, take: 10 });
  const poOrderIds = poOrders.map((o) => o.id);
  const allocLotsOfPo = poOrderIds.length
    ? await prisma.$queryRaw<{ lot_id: number }[]>(sql`SELECT DISTINCT lot_id FROM rm_lot_allocations WHERE active AND order_id IN (${Prisma.join(poOrderIds)})`).catch(() => [])
    : [];
  const lotRows = await prisma.rmReceiptLot.findMany({
    where: {
      OR: [
        { heatNo: like },
        ...(query.lotId ? [{ id: query.lotId }] : []),
        { receipt: { receiptNo: like } },
        { receipt: { invoiceNo: like } },
        ...(poOrderIds.length ? [{ receipt: { orderId: { in: poOrderIds } } }] : []),
        ...(allocLotsOfPo.length ? [{ id: { in: allocLotsOfPo.map((a) => a.lot_id) } }] : []),
      ],
    },
    include: { receipt: { select: { orderId: true, receiptNo: true, receiptDate: true, supplier: true, invoiceNo: true, millTcKey: true, order: { select: { poNumber: true } } } } },
    orderBy: { id: 'desc' },
    take: MAX_LOTS + 1,
  });
  if (lotRows.length > MAX_LOTS) notes.push(`More than ${MAX_LOTS} RM lots match – the latest ${MAX_LOTS} are shown; type more of the heat no. / PO.`);
  const lotsIn = lotRows.slice(0, MAX_LOTS);
  const lotIds = lotsIn.map((l) => l.id);

  // 2. Bars to orders: active allocations of these lots.
  const allocs = lotIds.length
    ? await prisma.$queryRaw<{ lot_id: number; order_id: number | null; po_number: string | null; bars: number; kg: number; basis: string }[]>(sql`
        SELECT a.lot_id, a.order_id, o.po_number, a.bars, a.kg::float AS kg, a.basis
        FROM rm_lot_allocations a LEFT JOIN orders o ON o.id = a.order_id
        WHERE a.active AND a.lot_id IN (${Prisma.join(lotIds)}) ORDER BY a.lot_id DESC, a.bars DESC`).catch(() => [])
    : [];
  const scopeLots: ScopeLot[] = lotsIn.map((l) => ({
    id: l.id,
    sectionKey: l.sectionKey,
    receivedOrderId: l.receipt.orderId,
    allocatedOrderIds: [...new Set(allocs.filter((a) => a.lot_id === l.id && a.order_id).map((a) => a.order_id!))],
  }));

  // 3. Entries naming one of the lots ("… lot #N" in the remark / material source).
  const named = lotIds.length
    ? (await prisma.$queryRaw<{ card_line_id: number | null; order_id: number | null; manual_mark_no: string | null; text: string | null }[]>(sql`
        SELECT card_line_id, order_id, manual_mark_no, concat_ws(' | ', remark, material_source) AS text
        FROM production_entry WHERE concat_ws(' | ', remark, material_source) ~* 'lot[[:space:]]*#[[:space:]]*[0-9]' LIMIT 5000`).catch(() => [])).filter((e) => lotIdsInText(e.text).some((id) => lotIds.includes(id)))
    : [];

  // 4. Card lines of every order in question (with the card's section), and of the searched mark.
  const scopeOrderIds = [...new Set([...poOrderIds, ...scopeLots.flatMap((l) => [...l.allocatedOrderIds, ...(l.receivedOrderId ? [l.receivedOrderId] : [])]), ...named.map((e) => e.order_id).filter((x): x is number => !!x)])];
  const namedLineIds = named.map((e) => e.card_line_id).filter((x): x is number => !!x);
  const cardLines = await prisma.planCardLine.findMany({
    where: { OR: [...(scopeOrderIds.length ? [{ orderId: { in: scopeOrderIds } }] : []), ...(namedLineIds.length ? [{ id: { in: namedLineIds } }] : []), { markNo: { equals: query.text, mode: 'insensitive' as const } }] },
    select: { id: true, cardNo: true, orderId: true, poNumber: true, markNo: true, cutLengthMm: true, card: { select: { sectionKey: true } } },
    take: 5000,
  });
  const lines: ScopeLine[] = cardLines.map((l) => ({ cardLineId: l.id, orderId: l.orderId, markNo: l.markNo, sectionKey: l.card.sectionKey }));
  const scope = trailScope({
    query,
    lots: scopeLots,
    lines,
    namedEntries: named.map((e) => ({ cardLineId: e.card_line_id, orderId: e.order_id, markNo: e.manual_mark_no, text: e.text })),
    poOrderIds,
  });
  let keys = [...scope.keys()];
  if (keys.length > MAX_MARKS) {
    notes.push(`${keys.length} marks on the trail – the first ${MAX_MARKS} are shown; search a heat no. or mark to narrow it.`);
    keys = keys.slice(0, MAX_MARKS);
  }
  const keySet = new Set(keys);
  const inScope = (orderId: number | null | undefined, mark: string | null | undefined) => !!orderId && keySet.has(`${orderId}|${markKey(mark)}`);
  const markOrderIds = [...new Set(keys.map((k) => Number(k.split('|')[0])))];
  if (scopeLots.some((l) => !named.some((e) => lotIdsInText(e.text).includes(l.id)))) {
    notes.push('Cutting entries do not name every lot: those marks come from the order\'s lots of the same section (backward mapping) and are marked "Assumed".');
  }

  // 5. Stage entries of the marks (card lines + manual entries of the order / mark).
  const lineIdsInScope = cardLines.filter((l) => inScope(l.orderId, l.markNo)).map((l) => l.id);
  const lineOf = new Map(cardLines.map((l) => [l.id, l]));
  const entries = markOrderIds.length
    ? await prisma.cardEntry.findMany({
        where: { OR: [...(lineIdsInScope.length ? [{ cardLineId: { in: lineIdsInScope } }] : []), { orderId: { in: markOrderIds }, manualMarkNo: { not: null } }] },
        select: { cardLineId: true, cardNo: true, orderId: true, manualMarkNo: true, operation: true, qtyMade: true, entryDate: true, enteredAt: true },
        take: 20000,
      })
    : [];
  const orderPo = new Map((await prisma.order.findMany({ where: { id: { in: markOrderIds } }, select: { id: true, poNumber: true } })).map((o) => [o.id, o.poNumber]));
  const rows = new Map<string, TrailMarkRow>();
  for (const k of keys) {
    const s = scope.get(k)!;
    const ls = cardLines.filter((l) => l.orderId === s.orderId && markKey(l.markNo) === s.mark);
    rows.set(k, {
      orderId: s.orderId,
      poNumber: orderPo.get(s.orderId) ?? ls[0]?.poNumber ?? `#${s.orderId}`,
      mark: s.mark,
      basis: s.basis,
      basisLabel: TRAIL_BASIS_LABEL[s.basis],
      section: ls[0]?.card.sectionKey ?? null,
      cutLengthMm: ls[0]?.cutLengthMm ?? null,
      cards: [...new Set(ls.map((l) => l.cardNo))],
      made: {},
      firstDate: null,
      lastDate: null,
    });
  }
  const ops = new Set<string>();
  for (const e of entries) {
    const l = e.cardLineId ? lineOf.get(e.cardLineId) : undefined;
    const r = rows.get(`${l?.orderId ?? e.orderId}|${markKey(l?.markNo ?? e.manualMarkNo)}`);
    if (!r) continue;
    ops.add(e.operation);
    r.made[e.operation] = (r.made[e.operation] ?? 0) + e.qtyMade;
    if (e.cardNo && !r.cards.includes(e.cardNo)) r.cards.push(e.cardNo);
    const d = ymd(e.entryDate ?? e.enteredAt);
    if (d && (!r.firstDate || d < r.firstDate)) r.firstDate = d;
    if (d && (!r.lastDate || d > r.lastDate)) r.lastDate = d;
  }

  // 6. Galvanising challans, inspection call lines and dispatches (packing lists) of the marks.
  const ids = { in: markOrderIds };
  const [galv, insp, packed] = await Promise.all([
    prisma.galvChallan.findMany({ where: { orderId: ids }, include: { lines: true }, orderBy: { challanDate: 'asc' } }),
    prisma.inspectionCallLine.findMany({ where: { call: { orderId: ids } }, include: { call: { select: { orderId: true, callNo: true, callDate: true, status: true, miccNo: true } } } }),
    prisma.packingListLine.findMany({ where: { packingList: { orderId: ids, dispatchId: { not: null } } }, include: { packingList: { select: { orderId: true, dispatchId: true, listNo: true } } } }),
  ]);
  const galvRows = galv.flatMap((c) => c.lines.filter((l) => inScope(c.orderId, l.markNo)).map((l) => ({
    orderId: c.orderId, poNumber: orderPo.get(c.orderId) ?? '', mark: markKey(l.markNo), challanNo: c.challanNo, direction: c.direction, date: ymd(c.challanDate), galvaniser: c.jobWorker, pieces: l.pieces, blackKg: num(c.blackWtKg), galvKg: num(c.galvWtKg),
  })));
  const inspRows = insp.filter((l) => inScope(l.call.orderId, l.markNo)).map((l) => ({
    orderId: l.call.orderId, poNumber: orderPo.get(l.call.orderId) ?? '', mark: markKey(l.markNo), callNo: l.call.callNo, date: ymd(l.call.callDate), status: l.call.status, miccNo: l.call.miccNo, offered: l.inspQty, accepted: l.acceptedQty,
  })).sort((a, b) => String(a.date).localeCompare(String(b.date)));
  const packedIn = packed.filter((l) => inScope(l.packingList.orderId, l.markNo));
  const dispatchIds = [...new Set(packedIn.map((l) => l.packingList.dispatchId!))];
  const dispatches = dispatchIds.length ? await prisma.dispatch.findMany({ where: { id: { in: dispatchIds } }, select: { id: true, dispatchDate: true, invoiceNo: true, vehicleNo: true } }) : [];
  const dBy = new Map(dispatches.map((d) => [d.id, d]));
  const dispatchRows = packedIn.map((l) => {
    const d = dBy.get(l.packingList.dispatchId!);
    return { orderId: l.packingList.orderId, poNumber: orderPo.get(l.packingList.orderId) ?? '', mark: markKey(l.markNo), date: ymd(d?.dispatchDate), invoiceNo: d?.invoiceNo ?? null, vehicleNo: d?.vehicleNo ?? null, listNo: l.packingList.listNo, pieces: l.pieces, kg: num(l.galvKg) ?? num(l.blackKg) };
  }).sort((a, b) => String(a.date).localeCompare(String(b.date)));
  if (keys.length && !dispatchRows.length) notes.push('Dispatch is traced by mark through the dispatch packing lists; no packing list of a dispatch carries these marks yet.');

  return {
    query,
    notes,
    lots: lotsIn.map((l) => ({
      id: l.id,
      receiptNo: l.receipt.receiptNo,
      receiptDate: ymd(l.receipt.receiptDate),
      supplier: l.receipt.supplier,
      invoiceNo: l.receipt.invoiceNo,
      orderId: l.receipt.orderId,
      poNumber: l.receipt.order.poNumber,
      sectionKey: l.sectionKey,
      sectionLabel: l.sectionLabel,
      heatNo: l.heatNo,
      bars: l.nos,
      lengthMm: l.measuredLengthMm,
      kg: num(l.wtKg),
      decision: l.decision,
      tc: !!l.receipt.millTcKey,
    })),
    allocations: allocs.map((a) => ({ lotId: a.lot_id, orderId: a.order_id, poNumber: a.po_number, bars: a.bars, kg: a.kg, basis: a.basis })),
    stages: stageColumns(ops),
    marks: [...rows.values()],
    galv: galvRows,
    inspection: inspRows,
    dispatch: dispatchRows,
  };
}

export type MaterialTrail = NonNullable<Awaited<ReturnType<typeof materialTrail>>>;
