import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { COUNTED_BASIS, NETTED_BASES, countedIndentNo, countedReason, countedStillThere, pinRows, receivedBarsFor, type ReceivedBars, type ReceivedLotIn, type ReceivedUse } from '@/lib/rm/receivedBars';
import { lotAllocTable } from './lotAllocations';
import { lotShares } from './lotAllocationRead';
import type { Tx } from './common';

// Received bars given to an order (rm_lot_allocations PRIORITY / MANUAL / COUNTED), netted off its RM indent
// (Puja 11-12-2026: "Yes, fix the received bars gap"). Pure rules: src/lib/rm/receivedBars.ts.
//  - receivedBarsForOrder: the order's countable received bars (planOrderIndent nests its pieces on them first).
//  - On ISSUE (issueIndent): the draft's counted bars must still be the order's (else "generate again"), then they are
//    pinned to the order (basis COUNTED, reason "Counted on indent IND-…", edit_logs) – the automatic re-allocation keeps
//    them while that indent is issued (allocateLots), a re-allocation by hand must leave the order those bars.
//  - On CANCEL (cancelIndent): its COUNTED rows are free again at the next automatic run (run right after the cancel).

const sql = Prisma.sql;
type Db = Tx | typeof prisma;
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const ymd = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);

/** Received bars of usable lots given to the order (not its own indent's lots), less bars other orders' jobs took. */
export async function receivedBarsForOrder(db: Db, orderId: number): Promise<ReceivedBars[]> {
  if (!(await lotAllocTable())) return [];
  const ids = (
    await db
      .$queryRaw<{ lot_id: number }[]>(sql`SELECT DISTINCT lot_id FROM rm_lot_allocations WHERE active AND order_id = ${orderId} AND basis IN (${Prisma.join([...NETTED_BASES])})`)
      .catch(() => [] as { lot_id: number }[])
  ).map((r) => r.lot_id);
  if (!ids.length) return [];
  const { pendingDeleteIds } = await import('@/modules/stores/server/entryDelete');
  const [lots, shares, jobs, held] = await Promise.all([
    db.rmReceiptLot.findMany({
      where: { id: { in: ids } },
      select: { id: true, sectionKey: true, sectionLabel: true, orderedLengthMm: true, measuredLengthMm: true, nos: true, decision: true, lengthStatus: true, indentLineId: true, receipt: { select: { supplier: true, receiptDate: true, order: { select: { poNumber: true } } } } },
    }),
    lotShares(ids),
    db.$queryRaw<{ source_id: number; order_id: number; bars: number }[]>(sql`
      SELECT source_id, order_id, sum(greatest(bars, bars_pulled))::int AS bars FROM production_jobs
      WHERE source_type = 'RECEIPT' AND source_id IN (${Prisma.join(ids)}) GROUP BY 1, 2`),
    pendingDeleteIds(db as typeof prisma, 'RM_LOT'),
  ]);
  const lineIds = [...new Set(lots.map((l) => l.indentLineId).filter((x): x is number => !!x))];
  const [lines, masters] = await Promise.all([
    lineIds.length ? db.rmIndentLine.findMany({ where: { id: { in: lineIds } }, select: { id: true, indent: { select: { indentNo: true, orderId: true, order: { select: { poNumber: true } } } } } }) : [],
    db.sectionMaster.findMany({ where: { sectionKey: { in: [...new Set(lots.map((l) => l.sectionKey))] } }, select: { sectionKey: true, label: true } }),
  ]);
  const lineOf = new Map(lines.map((l) => [l.id, l.indent]));
  const label = new Map(masters.map((m) => [m.sectionKey, m.label]));
  const jobBars = new Map<number, Record<number, number>>();
  for (const j of jobs) jobBars.set(j.source_id, { ...(jobBars.get(j.source_id) ?? {}), [j.order_id]: Number(j.bars) });
  const onHold = new Set(held);
  const input: ReceivedLotIn[] = lots.map((l) => {
    const ind = l.indentLineId ? lineOf.get(l.indentLineId) : undefined;
    return {
      lotId: l.id,
      sectionKey: l.sectionKey,
      sectionLabel: label.get(l.sectionKey) ?? l.sectionLabel,
      orderedLengthMm: l.orderedLengthMm,
      measuredLengthMm: l.measuredLengthMm,
      nos: l.nos,
      decision: l.decision,
      lengthStatus: l.lengthStatus,
      onHold: onHold.has(l.id),
      indentOrderId: ind?.orderId ?? null,
      shares: (shares.get(l.id) ?? []).map((s) => ({ orderId: s.orderId, bars: s.bars, basis: s.basis })),
      jobBars: jobBars.get(l.id) ?? {},
      vendor: l.receipt.supplier,
      receiptDate: ymd(l.receipt.receiptDate),
      indentNo: ind?.indentNo ?? null,
      poNumber: ind?.order.poNumber ?? l.receipt.order.poNumber,
    };
  });
  return receivedBarsFor(orderId, input);
}

/**
 * Issue (rule 224): the received bars the draft counted are still the order's – else refused ("generate again"); then
 * pinned to the order (COUNTED rows naming the indent), edit_logs per lot. Runs inside the issue transaction.
 */
export async function pinCountedOnIssue(tx: Tx, orderId: number, indentNo: string, counted: ReceivedUse[] | undefined, user: AuthUser): Promise<number> {
  const used = (counted ?? []).filter((u) => u.barsUsed > 0);
  if (!used.length) return 0;
  if (!(await lotAllocTable())) throw new UserError('This draft counted received bars but the lot allocation is not set up. Generate the indent again.');
  const now = new Map((await receivedBarsForOrder(tx, orderId)).map((b) => [b.lotId, b.bars]));
  const stale = countedStillThere(used, now);
  if (stale.length) throw new UserError(`Received bars counted on this draft are no longer all with this order (${stale.join('; ')}). Generate the indent again.`);
  for (const u of used) {
    const rows = await tx.$queryRaw<{ id: number; basis: string; bars: number; reason: string | null }[]>(sql`
      SELECT id, basis, bars, reason FROM rm_lot_allocations WHERE active AND lot_id = ${u.lotId} AND order_id = ${orderId} AND basis IN (${Prisma.join([...NETTED_BASES])}) ORDER BY id FOR UPDATE`);
    const pin = pinRows(rows, u.barsUsed);
    if (pin.counted < u.barsUsed) throw new UserError(`${u.source}: the order now has ${pin.counted} bars, the draft counted ${u.barsUsed}. Generate the indent again.`);
    const lot = await tx.$queryRaw<{ kgb: number }[]>(sql`
      SELECT coalesce(CASE WHEN l.wt_kg > 0 AND l.nos > 0 THEN l.wt_kg / l.nos END, l.measured_length_mm / 1000.0 * s.kg_per_m, 0)::float AS kgb
      FROM rm_receipt_lots l LEFT JOIN section_master s ON s.section_key = l.section_key WHERE l.id = ${u.lotId}`);
    const kgb = Number(lot[0]?.kgb ?? 0);
    const reason = countedReason(indentNo, pin.counted);
    await tx.$executeRaw(sql`UPDATE rm_lot_allocations SET active = false WHERE id IN (${Prisma.join(rows.map((r) => r.id))})`);
    await tx.$executeRaw(sql`INSERT INTO rm_lot_allocations (lot_id, order_id, indent_line_id, bars, kg, basis, reason, created_by_name)
      VALUES (${u.lotId}, ${orderId}, NULL, ${pin.counted}, ${r3(pin.counted * kgb)}, ${COUNTED_BASIS}, ${reason}, ${user.name})`);
    if (pin.rest) {
      const restReason = rows.find((r) => r.basis === pin.rest!.basis)?.reason ?? null;
      await tx.$executeRaw(sql`INSERT INTO rm_lot_allocations (lot_id, order_id, indent_line_id, bars, kg, basis, reason, created_by_name)
        VALUES (${u.lotId}, ${orderId}, NULL, ${pin.rest.bars}, ${r3(pin.rest.bars * kgb)}, ${pin.rest.basis}, ${restReason}, ${user.name})`);
    }
    await tx.editLog.create({
      data: {
        tableName: 'rm_receipt_lots',
        recordId: u.lotId,
        fieldName: 'allocation (counted on indent)',
        oldValue: rows.map((r) => `${orderId}:${r.bars} ${r.basis}${r.basis === COUNTED_BASIS ? ` (${countedIndentNo(r.reason) ?? 'indent'})` : ''}`).join(', '),
        newValue: `${orderId}:${pin.counted} ${COUNTED_BASIS} – ${reason}${pin.rest ? `; ${orderId}:${pin.rest.bars} ${pin.rest.basis}` : ''} (${u.source})`,
        ...auditUser(user),
      },
    });
  }
  return used.length;
}

/** Lots with COUNTED rows naming the indent (to free them after a cancel). */
export async function countedLotsOf(indentNo: string): Promise<number[]> {
  if (!(await lotAllocTable())) return [];
  const rows = await prisma
    .$queryRaw<{ lot_id: number }[]>(sql`SELECT DISTINCT lot_id FROM rm_lot_allocations WHERE active AND basis = ${COUNTED_BASIS} AND substring(reason from 'IND-[0-9]+-[0-9]+') = ${indentNo}`)
    .catch(() => [] as { lot_id: number }[]);
  return rows.map((r) => r.lot_id);
}
