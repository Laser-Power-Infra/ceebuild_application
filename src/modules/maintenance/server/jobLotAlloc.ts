// LOT_ALLOC_0612 (Puja 06-12-2026, Aanchal 4-5 Dec receipts): every received lot that is not rejected and has no
// allocation yet is split over the orders that need it – indent line's order first, then other live orders by priority
// (High > Normal > Low, then due date), the rest Free stock – in rm_lot_allocations (src/lib/rm/lotAllocate.ts).
// Dry run = the report only. Apply writes the rows with created_by_name = the run user; Undo deletes them.
// Reservations (production jobs) are not touched here: they follow on the next receipt / lot decision / re-plan / BOM
// confirm of each order.
import { needUser, type JobCtx, type JobReport } from './jobTypes';

type Row = Record<string, unknown>;

export async function runLotAlloc(ctx: JobCtx): Promise<JobReport> {
  const user = needUser(ctx);
  const apply = ctx.apply && !!user;
  const { prisma } = await import('@/lib/prisma');
  const { allocateLots, lotAllocTable } = await import('@/modules/rm/server/lotAllocations');
  if (!(await lotAllocTable())) {
    return { Summary: [{ Item: 'rm_lot_allocations', Value: 'NOT CREATED – apply migration 20261211230000_rm_lot_allocations first (Pending migrations above)' }] };
  }
  const ids = (
    await prisma.$queryRaw<{ id: number }[]>`SELECT l.id FROM rm_receipt_lots l
      WHERE l.decision <> 'REJECTED' AND NOT EXISTS (SELECT 1 FROM rm_lot_allocations a WHERE a.lot_id = l.id) ORDER BY l.id`
  ).map((r) => r.id);
  const run = await allocateLots(ids, apply ? user! : { id: null, name: 'dry run' }, { dry: !apply });

  const lots = ids.length
    ? await prisma.rmReceiptLot.findMany({ where: { id: { in: ids } }, select: { id: true, sectionKey: true, sectionLabel: true, measuredLengthMm: true, nos: true, decision: true, receipt: { select: { receiptNo: true, receiptDate: true, supplier: true, order: { select: { poNumber: true } } } } } })
    : [];
  const lm = new Map(lots.map((l) => [l.id, l]));
  const orderIds = [...new Set(run.rows.flatMap((r) => r.shares.map((s) => s.orderId)).filter((x): x is number => x !== null))];
  const pos = new Map((orderIds.length ? await prisma.order.findMany({ where: { id: { in: orderIds } }, select: { id: true, poNumber: true } }) : []).map((o) => [o.id, o.poNumber]));
  const detail: Row[] = [];
  const byBasis = new Map<string, { bars: number; kg: number }>();
  const byOrder = new Map<string, { bars: number; kg: number; lots: number }>();
  for (const r of run.rows) {
    const l = lm.get(r.lotId);
    for (const s of r.shares) {
      const po = s.orderId ? (pos.get(s.orderId) ?? `#${s.orderId}`) : 'FREE STOCK';
      detail.push({
        Lot: r.lotId,
        Receipt: l?.receipt.receiptNo ?? '',
        Date: l ? l.receipt.receiptDate.toISOString().slice(0, 10) : '',
        Supplier: l?.receipt.supplier ?? '',
        'Received on PO': l?.receipt.order.poNumber ?? '',
        Section: l?.sectionLabel ?? l?.sectionKey ?? '',
        'Length mm': l?.measuredLengthMm ?? '',
        'Lot bars': l?.nos ?? '',
        Decision: l?.decision ?? '',
        'Allocated to': po,
        Bars: s.bars,
        Kg: s.kg,
        Basis: s.basis,
      });
      const b = byBasis.get(s.basis) ?? { bars: 0, kg: 0 };
      b.bars += s.bars;
      b.kg += s.kg;
      byBasis.set(s.basis, b);
      const o = byOrder.get(po) ?? { bars: 0, kg: 0, lots: 0 };
      o.bars += s.bars;
      o.kg += s.kg;
      o.lots += 1;
      byOrder.set(po, o);
    }
  }
  return {
    Summary: [
      { Item: 'Mode', Value: apply ? 'APPLY' : 'DRY RUN – nothing written' },
      { Item: 'Lots without an allocation (not rejected)', Value: ids.length },
      { Item: apply ? 'Lots written' : 'Lots to write', Value: run.changed },
      { Item: 'Lots with a manual allocation (left as they are)', Value: run.manualKept },
      ...[...byBasis].map(([k, v]) => ({ Item: `Basis ${k}`, Value: `${v.bars} bars · ${Math.round(v.kg) / 1000} MT` })),
      { Item: 'Reservation', Value: 'Not re-run by this job – it follows on the next receipt / lot decision / re-plan / BOM confirm of each order' },
    ],
    'By order': [...byOrder].sort((a, b) => b[1].kg - a[1].kg).map(([po, v]) => ({ Order: po, Lots: v.lots, Bars: v.bars, MT: Math.round(v.kg) / 1000 })),
    Allocations: detail,
  };
}
