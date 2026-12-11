import 'server-only';
import { Prisma } from '@prisma/client';
import type { prisma } from '@/lib/prisma';

// Pieces cut so far per order + mark – ONE count for the daily plan (openDemand: open BOM balance), the open-stock match
// (loadNeeds) and the RM indent (planOrderIndent: "already cut", Puja 11-12-2026). Cut = production_entries of the
// cutting operations (CROPPING / SHEARING) booked to the order + mark: production-card lines and bar-card splits
// (bookOnLine), cutting jobs, manual entries once mapped, reassigned pieces (±) and the "From stock" entries of approved
// cut pieces / finished parts. Mark = upper(btrim(mark_no)).

const sql = Prisma.sql;
type Db = Prisma.TransactionClient | typeof prisma;

export const CUT_OPERATIONS: readonly string[] = ['CROPPING', 'SHEARING'];

export interface CutByMark {
  orderId: number;
  /** upper(btrim(mark_no)) */
  mark: string;
  pieces: number;
}

export async function cutPiecesByMark(db: Db, orderIds: number[]): Promise<CutByMark[]> {
  if (!orderIds.length) return [];
  return db.$queryRaw<CutByMark[]>(sql`SELECT order_id AS "orderId", upper(btrim(mark_no)) AS mark, coalesce(sum(pieces), 0)::int AS pieces
    FROM production_entries WHERE operation IN (${Prisma.join([...CUT_OPERATIONS])}) AND order_id IN (${Prisma.join(orderIds)}) GROUP BY 1, 2`);
}
