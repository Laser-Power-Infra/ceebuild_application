import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { consumedShareSql } from '@/lib/inspection/inspectionBackfill';

/** One share of a received lot: order (null = Free stock), bars, kg, basis INDENT / PRIORITY / MANUAL / FREE. */
export interface LotShare {
  lotId: number;
  orderId: number | null;
  indentLineId: number | null;
  bars: number;
  kg: number;
  basis: string;
}

type Row = { lot_id: number; order_id: number | null; indent_line_id: number | null; bars: number; kg: string; basis: string };

/**
 * Bars of lots used up by an inspection backfill (rule 227, consumedShareSql): cut for pieces inspected before, so never
 * stock, never planned or cut again. Key = lot id, value = { order -> bars }. Empty before the migration / on error.
 */
export async function consumedBars(lotIds?: number[]): Promise<Map<number, Map<number, number>>> {
  const out = new Map<number, Map<number, number>>();
  if (lotIds && !lotIds.length) return out;
  const rows = await prisma
    .$queryRawUnsafe<{ lot_id: number; order_id: number; bars: number }[]>(
      `SELECT a.lot_id, a.order_id, sum(a.bars)::int AS bars FROM rm_lot_allocations a WHERE ${consumedShareSql('a')}${lotIds ? ' AND a.lot_id = ANY($1::int[])' : ''} GROUP BY 1, 2`,
      ...(lotIds ? [lotIds] : []),
    )
    .catch(() => [] as { lot_id: number; order_id: number; bars: number }[]);
  for (const r of rows) out.set(r.lot_id, (out.get(r.lot_id) ?? new Map<number, number>()).set(r.order_id, Number(r.bars)));
  return out;
}

/** Used-up bars of one lot (all orders). */
export const consumedOf = (m: Map<number, Map<number, number>>, lotId: number) => [...(m.get(lotId)?.values() ?? [])].reduce((a, b) => a + b, 0);

/**
 * Active allocations of the given lots (Puja 06-12-2026). Before the migration, or for a lot with no allocation rows,
 * the whole lot is its receipt's order (basis INDENT) – the old behaviour.
 */
export async function lotShares(lotIds: number[]): Promise<Map<number, LotShare[]>> {
  const out = new Map<number, LotShare[]>();
  if (!lotIds.length) return out;
  const rows = await prisma
    .$queryRaw<Row[]>(
      Prisma.sql`SELECT lot_id, order_id, indent_line_id, bars, kg::text AS kg, basis FROM rm_lot_allocations WHERE active AND lot_id IN (${Prisma.join(lotIds)}) ORDER BY id`,
    )
    .catch(() => [] as Row[]);
  for (const r of rows) {
    const a = out.get(r.lot_id) ?? [];
    a.push({ lotId: r.lot_id, orderId: r.order_id, indentLineId: r.indent_line_id, bars: Number(r.bars), kg: Number(r.kg), basis: r.basis });
    out.set(r.lot_id, a);
  }
  const missing = lotIds.filter((id) => !out.has(id));
  if (missing.length) {
    const lots = await prisma.rmReceiptLot.findMany({ where: { id: { in: missing } }, select: { id: true, nos: true, wtKg: true, indentLineId: true, receipt: { select: { orderId: true } } } }).catch(() => []);
    for (const l of lots) out.set(l.id, [{ lotId: l.id, orderId: l.receipt.orderId, indentLineId: l.indentLineId ?? null, bars: Number(l.nos ?? 0), kg: Number(l.wtKg ?? 0), basis: 'INDENT' }]);
  }
  return out;
}
