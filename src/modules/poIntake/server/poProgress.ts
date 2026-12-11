import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { toNum } from '@/lib/bom/parse';
import type { CostResult } from '@/lib/costing/calc';
import { computePoProgress, toProfitRow, type PoProfitRow, type PoProgressInput, type PoProgressResult, type QtyEntryIn } from '@/lib/costing/poProgress';
import { allRates } from '@/modules/costing/server/master';
import { getPlanSettings } from '@/modules/settings/server';
import { orderedRatesBySection } from '@/lib/planning/indentView';
import { ORDER_STATS, STATUS_SQL } from '@/modules/orders/server/query';
import { REWORK_COST_LABELS, type ReworkCostKind } from '@/modules/rework/types';
import { vouchersFor } from '@/modules/finance/server/tallyLinks';
import { orderClientLabel } from '@/lib/orders/clientRef';

// Live cost progress / interest / net profit per PO (Puja 28-11-2026). Reads the entries of each
// order and hands them to the pure calculator (src/lib/costing/poProgress.ts). Nothing is stored:
// every figure is recomputed on each load from the entries and the Costing Master.

const sql = Prisma.sql;
const dec = (d: Prisma.Decimal | null | undefined) => (d === null || d === undefined ? null : d.toNumber());
const ymd = (d: Date) => d.toISOString().slice(0, 10);
const today = () => new Date().toISOString().slice(0, 10);
const up = (s: string | null | undefined) => String(s ?? '').trim().toUpperCase();
/** Cutting operations: pieces cut = pieces produced (same rule as the Control Tower pipeline). */
const CUT_OPS = ['CROPPING', 'SHEARING'];

/** Order-level figures taken from the applied quotation costings of the order's items. */
interface CostingFacts {
  fabPerKg: { value: number; ref: string } | null;
  boPerKg: { value: number; ref: string } | null;
  quotedVaPct: number | null;
  vaByItem: Map<number, number>;
  galvanised: boolean | null;
}

async function costingFacts(itemIdsByOrder: Map<number, number[]>): Promise<Map<number, CostingFacts>> {
  const all = [...new Set([...itemIdsByOrder.values()].flat())];
  const rows = all.length
    ? await prisma.itemCosting.findMany({
        where: { itemId: { in: all }, applied: true },
        orderBy: { id: 'desc' },
        select: { id: true, itemId: true, vaPct: true, sellTotal: true, detail: true, flags: true, bom: { select: { galvanised: true } } },
      })
    : [];
  const latest = new Map<number, (typeof rows)[number]>();
  for (const r of rows) if (!latest.has(r.itemId)) latest.set(r.itemId, r);
  const out = new Map<number, CostingFacts>();
  for (const [orderId, ids] of itemIdsByOrder) {
    const cs = [...new Set(ids)].map((i) => latest.get(i)).filter((c): c is NonNullable<typeof c> => !!c);
    let fab = 0;
    let bo = 0;
    let black = 0;
    let vaW = 0;
    let sellW = 0;
    const vaByItem = new Map<number, number>();
    for (const c of cs) {
      const res = (c.detail as unknown as { result?: CostResult } | null)?.result;
      const flags = c.flags as unknown as { effectiveVaPct?: number } | null;
      const va = typeof flags?.effectiveVaPct === 'number' ? flags.effectiveVaPct : c.vaPct.toNumber();
      vaByItem.set(c.itemId, va);
      const sell = c.sellTotal.toNumber();
      vaW += va * sell;
      sellW += sell;
      for (const l of res?.lines ?? []) {
        if (l.status !== 'COSTED') continue;
        if (l.category === 'STRUCTURE') {
          fab += l.fab * l.sets;
          black += l.blackWtKg * l.sets;
        } else bo += l.rm * l.sets;
      }
    }
    const ref = cs.map((c) => `costing #${c.id}`).join(', ');
    out.set(orderId, {
      fabPerKg: black > 0 ? { value: fab / black, ref } : null,
      boPerKg: black > 0 && bo > 0 ? { value: bo / black, ref } : null,
      quotedVaPct: sellW > 0 ? vaW / sellW : null,
      vaByItem,
      galvanised: cs.length ? cs.some((c) => c.bom.galvanised) : null,
    });
  }
  return out;
}

/** Everything the calculator needs for a set of orders, in a fixed number of queries. */
async function loadInputs(orderIds: number[]): Promise<Map<number, { order: { orderId: number; poNumber: string; client: string | null }; input: PoProgressInput; tally: Map<string, string> }>> {
  const out = new Map<number, { order: { orderId: number; poNumber: string; client: string | null }; input: PoProgressInput; tally: Map<string, string> }>();
  if (!orderIds.length) return out;
  const where = { orderId: { in: orderIds } };
  const [orders, sections, rates, settings, uploads] = await Promise.all([
    prisma.order.findMany({
      where: { id: { in: orderIds } },
      select: {
        id: true, poNumber: true, client: true, project: true, endClient: true, scheme: true, poDate: true, deliveryDue: true, creditDays: true, state: true, contractValue: true, basicValue: true, gstPct: true,
        docket: { select: { partyName: true, state: true, deliveryState: true } },
        poLines: { orderBy: { lineNo: 'asc' } },
        lines: { select: { sourceItemId: true, qty: true, price: true } },
      },
    }),
    prisma.sectionMaster.findMany({ select: { sectionKey: true, kgPerM: true } }),
    allRates(),
    getPlanSettings(),
    prisma.bomUpload.groupBy({ by: ['orderId'], where, _max: { id: true } }),
  ]);
  const uploadIds = uploads.map((u) => u._max.id).filter((x): x is number => x !== null);
  const [pieces, lots, pulls, entries, challans, dispatches, invoices, orderedLines, reworkCosts, reworkItemCosts] = await Promise.all([
    prisma.bomPiece.findMany({ where: { uploadId: { in: uploadIds }, scopeRemoved: false, clientSupply: false }, select: { orderId: true, sectionKey: true, markNo: true, totalQty: true, totalWtKg: true } }),
    prisma.rmReceiptLot.findMany({
      where: { receipt: { orderId: { in: orderIds } } },
      select: { id: true, sectionKey: true, decision: true, wtKg: true, measuredLengthMm: true, nos: true, debitAmount: true, receipt: { select: { orderId: true, receiptNo: true, receiptDate: true, invoiceRate: true, indentId: true } } },
    }),
    prisma.productionJobBooking.findMany({
      where: { barsPulled: { gt: 0 }, jobLine: { job: { orderId: { in: orderIds }, sourceType: 'STOCK' } } },
      select: { id: true, entryDate: true, barsPulled: true, jobLine: { select: { job: { select: { orderId: true, jobNo: true, sectionKey: true, barLengthMm: true } } } } },
    }),
    prisma.productionEntry.findMany({ where: { ...where, operation: { in: CUT_OPS } }, select: { id: true, orderId: true, entryDate: true, markNo: true, pieces: true, labourBy: true } }),
    prisma.galvChallan.findMany({ where, select: { id: true, orderId: true, challanNo: true, direction: true, challanDate: true, blackWtKg: true, galvWtKg: true, lines: { select: { markNo: true, pieces: true } } } }),
    prisma.dispatch.findMany({ where, select: { id: true, orderId: true, dispatchDate: true, wtKg: true, invoiceNo: true } }),
    prisma.invoice.findMany({ where, select: { orderId: true, invoiceNo: true, invoiceDate: true, taxableAmount: true, totalAmount: true, wtKg: true } }),
    // Indent lines with an ordered rate ("Ordered to", Puja 28-11): their rate is the RM cost.
    prisma.rmIndentLine.findMany({
      where: { orderRate: { not: null }, orderedToKind: { not: 'STOCK' }, indent: { orderId: { in: orderIds }, status: { not: 'CANCELLED' } } },
      select: { sectionKey: true, barLengthMm: true, bars: true, bufferBars: true, orderedBars: true, kgPerM: true, orderRate: true, orderedToName: true, orderRev: true, indent: { select: { orderId: true, indentNo: true } } },
    }),
    // Rework orders of these POs (Puja 30-11): their cost is booked against the parent PO.
    prisma.reworkCost.findMany({
      where: { rework: { parentOrderId: { in: orderIds } } },
      orderBy: { costDate: 'asc' },
      select: { id: true, kind: true, costDate: true, amount: true, ref: true, note: true, rework: { select: { parentOrderId: true, reworkNo: true } } },
    }),
    // Rework tab items (reassign / modify, internal NCR, client return – 02-12-2026): cost booked to the item's order.
    prisma.reworkItemCost.findMany({
      where: { deletedAt: null, item: { deletedAt: null, orderId: { in: orderIds } } },
      orderBy: { costDate: 'asc' },
      select: { id: true, head: true, costDate: true, amount: true, note: true, item: { select: { orderId: true, itemNo: true } } },
    }),
  ]);
  const sectionKgm = Object.fromEntries(sections.map((s) => [s.sectionKey, s.kgPerM.toNumber()]));
  // Outside job work sent (OUT challan lines on cards of these orders) at the vendor rate contract (KG / PIECE).
  const [jwLines, contracts] = await Promise.all([
    prisma.outsideChallanLine.findMany({ where: { challan: { direction: 'OUT' }, card: { orderId: { in: orderIds } } }, select: { id: true, qty: true, weightKg: true, challan: { select: { id: true, challanNo: true, challanDate: true, partyId: true, partyName: true } }, card: { select: { orderId: true, process: true, unitWtKg: true, markNo: true } } } }).catch(() => []),
    prisma.vendorRateContract.findMany({ select: { partyId: true, process: true, rateBasis: true, rate: true, effectiveFrom: true, validTo: true } }).catch(() => []),
  ]);
  const jobWork = jwLines.filter((l) => l.card).map((l) => {
    const d = ymd(l.challan.challanDate)!;
    const kg = l.weightKg !== null ? dec(l.weightKg)! : l.qty * (dec(l.card!.unitWtKg) ?? 0);
    const c = contracts
      .filter((x) => x.partyId === l.challan.partyId && (!x.process || !l.card!.process || x.process.toUpperCase() === l.card!.process.toUpperCase()) && ymd(x.effectiveFrom)! <= d && (!x.validTo || ymd(x.validTo)! >= d))
      .sort((a, b) => b.effectiveFrom.getTime() - a.effectiveFrom.getTime())[0];
    const amount = !c ? null : c.rateBasis === 'PIECE' ? l.qty * c.rate.toNumber() : c.rateBasis === 'KG' ? kg * c.rate.toNumber() : null;
    return { challanId: l.challan.id, orderId: l.card!.orderId, ref: `Job-work challan ${l.challan.challanNo} (${l.card!.markNo} x ${l.qty})`, date: d, kg, amount, note: c ? `${l.challan.partyName ?? ''} contract ${c.rateBasis} Rs ${c.rate.toNumber()}` : `no rate contract for ${l.challan.partyName ?? 'the party'} – cost 0` };
  });

  // Tally voucher of each cost line (tally_links, user 05-12-2026): shown on the line only – the cost never comes from Tally.
  const receiptIndentIds = [...new Set(lots.map((l) => l.receipt.indentId).filter((x): x is number => !!x))];
  const indentLines = receiptIndentIds.length ? await prisma.rmIndentLine.findMany({ where: { indentId: { in: receiptIndentIds } }, select: { id: true, indentId: true, sectionKey: true } }) : [];
  const vouchers = await vouchersFor([
    ...indentLines.map((l) => ({ appTable: 'rm_indent_lines', appId: String(l.id) })),
    ...challans.map((c) => ({ appTable: 'galv_challans', appId: String(c.id) })),
    ...[...new Set(jobWork.map((j) => j.challanId))].map((id) => ({ appTable: 'outside_challans', appId: String(id) })),
  ]);
  // Additional-supply lots (R93): their loss lines are booked to the original order (guarded until the migration runs).
  const addlCosts = await prisma
    .$queryRaw<{ id: number; order_id: number; lot_no: string; head: string; amount: number | null; note: string | null; created_at: Date }[]>(
      sql`SELECT c.id, l.order_id, l.lot_no, c.head, c.amount::float AS amount, c.note, c.created_at FROM additional_supply_cost_lines c JOIN additional_supply_lots l ON l.id = c.lot_id WHERE l.order_id IN (${Prisma.join(orderIds)})`,
    )
    .catch(() => []);

  // Items quoted for each order: PO lines' quoted item, else the order lines' docket items.
  const itemIdsByOrder = new Map<number, number[]>();
  for (const o of orders) {
    const ids = [...o.poLines.map((l) => l.quotedItemId), ...o.lines.map((l) => l.sourceItemId)].filter((x): x is number => x !== null);
    itemIdsByOrder.set(o.id, ids);
  }
  const facts = await costingFacts(itemIdsByOrder);
  const asOf = today();

  for (const o of orders) {
    const f = facts.get(o.id);
    const zinc = (rates.filter((r) => r.kind === 'ZINC_PCT' && r.effectiveFrom <= asOf).sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? 1 : -1))[0]?.value ?? 0) / 100;
    const galvanised = f?.galvanised ?? true;
    const myPieces = pieces.filter((p) => p.orderId === o.id);
    // BOM unit weight per mark (kg/piece).
    const unit = new Map<string, { kg: number; qty: number }>();
    for (const p of myPieces) {
      const u = unit.get(up(p.markNo)) ?? { kg: 0, qty: 0 };
      u.kg += dec(p.totalWtKg) ?? 0;
      u.qty += dec(p.totalQty) ?? 0;
      unit.set(up(p.markNo), u);
    }
    const unitWt = (mark: string) => {
      const u = unit.get(up(mark));
      return u && u.qty > 0 ? u.kg / u.qty : 0;
    };
    const planned = new Map<string, number>();
    for (const p of myPieces) if (p.sectionKey) planned.set(p.sectionKey, (planned.get(p.sectionKey) ?? 0) + (dec(p.totalWtKg) ?? 0));

    // Quoted kg when there is no BOM yet (PO lines in MT / KG).
    const wt = (u: string | null) => (/^(MT|MTS|TON|TONS|TONNE|TONNES)$/.test(up(u).replace(/[.\s]/g, '')) ? 1000 : /^(KG|KGS)$/.test(up(u).replace(/[.\s]/g, '')) ? 1 : 0);
    const quotedKg = o.poLines.reduce((a, l) => a + (dec(l.qty) ?? 0) * wt(l.unit), 0);

    const galvOut: QtyEntryIn[] = [];
    const galvIn: QtyEntryIn[] = [];
    for (const c of challans.filter((x) => x.orderId === o.id)) {
      const blackFromLines = c.lines.reduce((a, l) => a + l.pieces * unitWt(l.markNo), 0);
      if (c.direction === 'OUT') galvOut.push({ ref: `Galv challan ${c.challanNo} (OUT)`, date: ymd(c.challanDate), kg: dec(c.blackWtKg) ?? blackFromLines });
      else galvIn.push({ ref: `Galv challan ${c.challanNo} (IN)`, date: ymd(c.challanDate), kg: dec(c.galvWtKg) ?? blackFromLines * (1 + zinc) });
    }
    const gst = dec(o.gstPct) ?? 18;
    const fallbackPoValue = dec(o.basicValue) ?? (o.lines.reduce((a, l) => a + (toNum(l.qty) ?? 0) * (toNum(l.price) ?? 0), 0) || (dec(o.contractValue) ?? null));

    const tally = new Map<string, string>();
    for (const l of lots.filter((x) => x.receipt.orderId === o.id && x.receipt.indentId)) {
      const t = indentLines.filter((il) => il.indentId === l.receipt.indentId && il.sectionKey === l.sectionKey).map((il) => vouchers.get(`rm_indent_lines:${il.id}`)).filter(Boolean);
      if (t.length) tally.set(`Receipt ${l.receipt.receiptNo} lot #${l.id}`, [...new Set(t)].join(', '));
    }
    for (const c of challans.filter((x) => x.orderId === o.id)) {
      const t = vouchers.get(`galv_challans:${c.id}`);
      if (t) tally.set(`Galv challan ${c.challanNo} (${c.direction === 'OUT' ? 'OUT' : 'IN'})`, t);
    }
    for (const j of jobWork.filter((x) => x.orderId === o.id)) {
      const t = vouchers.get(`outside_challans:${j.challanId}`);
      if (t) tally.set(j.ref, t);
    }
    out.set(o.id, {
      tally,
      order: { orderId: o.id, poNumber: o.poNumber, client: orderClientLabel({ ...o, state: o.state ?? o.docket.deliveryState ?? o.docket.state ?? null }) },
      input: {
        asOf,
        rates,
        galvanised,
        destState: o.docket.deliveryState || o.docket.state || o.state || null,
        planned: [...planned].map(([sectionKey, kg]) => ({ sectionKey, kg })),
        plannedFallbackKg: galvanised ? quotedKg / (1 + zinc) : quotedKg,
        sectionKgm,
        orderedRm: orderedRatesBySection(
          orderedLines
            .filter((l) => l.indent.orderId === o.id)
            .map((l) => ({
              sectionKey: l.sectionKey,
              kg: (l.barLengthMm / 1000) * (l.orderedBars ?? l.bars + l.bufferBars) * (dec(l.kgPerM) ?? sectionKgm[l.sectionKey] ?? 0),
              rate: dec(l.orderRate),
              ref: `${l.indent.indentNo}${l.orderedToName ? ` ordered to ${l.orderedToName}` : ''}${l.orderRev ? ` ${l.orderRev}` : ''}`,
            })),
        ),
        receipts: lots
          .filter((l) => l.receipt.orderId === o.id)
          .map((l) => ({ lotId: l.id, receiptNo: l.receipt.receiptNo, date: ymd(l.receipt.receiptDate), sectionKey: l.sectionKey, decision: l.decision, wtKg: dec(l.wtKg), measuredLengthMm: l.measuredLengthMm, nos: l.nos, debitAmount: dec(l.debitAmount), invoiceRate: dec(l.receipt.invoiceRate) })),
        jobWork: jobWork.filter((j) => j.orderId === o.id),
        stockPulls: pulls
          .filter((b) => b.jobLine.job.orderId === o.id)
          .map((b) => ({ bookingId: b.id, jobNo: b.jobLine.job.jobNo, date: ymd(b.entryDate), sectionKey: b.jobLine.job.sectionKey, barLengthMm: b.jobLine.job.barLengthMm ?? 0, barsPulled: b.barsPulled })),
        produced: entries.filter((e) => e.orderId === o.id).map((e) => ({ ref: `Production entry #${e.id} (${e.markNo} x ${e.pieces})`, date: ymd(e.entryDate), kg: e.pieces * unitWt(e.markNo), labourBy: e.labourBy })),
        galvOut,
        galvIn,
        dispatches: dispatches.filter((d) => d.orderId === o.id).map((d) => ({ ref: `Dispatch #${d.id}${d.invoiceNo ? ` (inv ${d.invoiceNo})` : ''}`, date: ymd(d.dispatchDate), kg: dec(d.wtKg) ?? 0 })),
        // Taxable value; an invoice without it: total / (1 + GST %).
        invoices: invoices
          .filter((i) => i.orderId === o.id)
          .map((i) => ({ invoiceNo: i.invoiceNo, date: ymd(i.invoiceDate), amount: dec(i.taxableAmount) ?? i.totalAmount.toNumber() / (1 + gst / 100), wtKg: dec(i.wtKg) })),
        fabPerKg: f?.fabPerKg ?? null,
        boPerKg: f?.boPerKg ?? null,
        quotedVaPct: f?.quotedVaPct ?? null,
        poLines: o.poLines.map((l) => ({
          id: l.id,
          lineNo: l.lineNo,
          description: l.description,
          unit: l.unit,
          qty: dec(l.qty),
          rate: dec(l.unitRate),
          value: dec(l.lineValue),
          quotedVaPct: l.quotedItemId !== null ? (f?.vaByItem.get(l.quotedItemId) ?? null) : null,
        })),
        fallbackPoValue,
        deliveryDue: o.deliveryDue ? ymd(o.deliveryDue) : null,
        paymentTermsDays: o.creditDays ?? settings.paymentTermsDays,
        reworkCosts: reworkCosts
          .filter((c) => c.rework.parentOrderId === o.id)
          .map((c) => ({ ref: `Rework ${c.rework.reworkNo}: ${REWORK_COST_LABELS[c.kind as ReworkCostKind] ?? c.kind}${c.ref ? ` (${c.ref})` : ''} #${c.id}`, date: ymd(c.costDate), amount: c.amount.toNumber(), note: c.note }))
          .concat(reworkItemCosts.filter((c) => c.item.orderId === o.id).map((c) => ({ ref: `Rework item ${c.item.itemNo}: ${c.head} #${c.id}`, date: ymd(c.costDate), amount: c.amount.toNumber(), note: c.note })))
          .concat(addlCosts.filter((c) => c.order_id === o.id && c.amount !== null).map((c) => ({ ref: `Additional supply ${c.lot_no} (loss): ${c.head} #${c.id}`, date: ymd(c.created_at), amount: c.amount!, note: c.note }))),
      },
    });
  }
  return out;
}

/** Tally voucher added to the note of each matched cost line (display only). */
function withTally(r: PoProgressResult, tally: Map<string, string>): PoProgressResult {
  if (!tally.size) return r;
  return { ...r, items: r.items.map((i) => (tally.has(i.ref) ? { ...i, note: [i.note, `Tally ${tally.get(i.ref)}`].filter(Boolean).join('; ') } : i)) };
}

/** Cost progress, interest and net profit of one order (PO details tab, Admin only). */
export async function getPoProgress(orderId: number): Promise<PoProgressResult> {
  const o = await prisma.order.findUnique({ where: { id: orderId }, select: { orderType: true, parentOrder: { select: { poNumber: true } } } });
  if (o?.orderType === 'REWORK') throw new UserError(`Rework order: no billing and no profit of its own – its cost is booked against the parent PO ${o.parentOrder?.poNumber ?? ''} (see that PO's details).`);
  const m = await loadInputs([orderId]);
  const x = m.get(orderId);
  if (!x) throw new UserError('Order not found.');
  return withTally(computePoProgress(x.input), x.tally);
}

/** Cost progress of several orders in one load (finance module, src/modules/finance). */
export async function getPoProgressMany(orderIds: number[]): Promise<Map<number, PoProgressResult>> {
  const m = await loadInputs(orderIds);
  return new Map([...m].map(([id, x]) => [id, withTally(computePoProgress(x.input), x.tally)]));
}

/** Net profit of every open PO (not cancelled / superseded, not closed) for the Control Tower. */
export async function listPoProfit(): Promise<PoProfitRow[]> {
  const ids = await prisma.$queryRaw<{ id: number }[]>(sql`SELECT o.id FROM orders o ${ORDER_STATS}
    WHERE o.cancel_status IS NULL AND o.order_type <> 'REWORK' AND ${STATUS_SQL} <> 'Closed' ORDER BY o.po_date, o.id`);
  const m = await loadInputs(ids.map((r) => r.id));
  return ids
    .map((r) => m.get(r.id))
    .filter((x): x is NonNullable<typeof x> => !!x)
    .map((x) => toProfitRow(x.order, computePoProgress(x.input)));
}
