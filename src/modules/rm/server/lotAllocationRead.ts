import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';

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
