import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { buildPartIndex, holdSummary, type HoldSummary, type PartIndex } from '@/lib/assembly/partNo';

// Part No. per BOM line / mark of the orders' current BOM (latest upload) and the supply hold
// (DISCLAIMER lines excluded from supply until the client confirms in writing).

type Db = Prisma.TransactionClient | typeof prisma;
const n = (v: Prisma.Decimal | null) => (v === null ? null : v.toNumber());

async function currentPieces(orderIds: number[], db: Db) {
  const ids = [...new Set(orderIds.filter((x) => Number.isSafeInteger(x) && x > 0))];
  if (!ids.length) return [];
  const ups = await db.$queryRaw<{ id: number }[]>(Prisma.sql`SELECT DISTINCT ON (order_id) id FROM bom_uploads WHERE order_id IN (${Prisma.join(ids)}) ORDER BY order_id, id DESC`);
  if (!ups.length) return [];
  const rows = await db.bomPiece.findMany({
    where: { uploadId: { in: ups.map((u) => u.id) } },
    orderBy: { rowNo: 'asc' },
    select: { id: true, orderId: true, markNo: true, partNo: true, supplyHold: true, supplyHoldReason: true, totalQty: true, totalWtKg: true },
  });
  return rows.map((r) => ({ ...r, totalQty: n(r.totalQty), totalWtKg: n(r.totalWtKg) }));
}

/** Part no. / hold per BOM line id and per order + mark (current BOM of each order). */
export async function partIndexFor(orderIds: number[], db: Db = prisma): Promise<PartIndex> {
  return buildPartIndex(await currentPieces(orderIds, db));
}

/** Lines of the order's current BOM on supply hold vs the whole BOM. */
export async function supplyHoldFor(orderId: number, db: Db = prisma): Promise<HoldSummary> {
  return holdSummary(await currentPieces([orderId], db));
}
