import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import type { JwoData } from './jwOrders';

// Month-wise backward mapping (Puja 17-12-2026): the legacy Material Transaction sheet per month (MT by movement), next to
// how much of that month is mapped – job-work bills to orders, old dispatch lines to their PO.

const sql = Prisma.sql;
export interface MovementMonth {
  month: string;
  mt: Record<string, number>;
  bills: number;
  billsMapped: number;
  dispatchLines: number;
  dispatchMapped: number;
}
export const MOVE_COLS = ['ANIL OUT', 'ANIL IN', 'GAL OUT', 'GAL IN', 'SALE'] as const;

export async function movementMonths(d: JwoData): Promise<MovementMonth[]> {
  const [mv, dp] = await Promise.all([
    prisma.$queryRaw<{ m: string; t: string; mt: number }[]>(sql`SELECT to_char(move_date, 'YYYY-MM') AS m, move_type AS t, (sum(coalesce(kg_legacy, kg_std)) / 1000)::float AS mt
      FROM lg_movement_link WHERE source = 'S1' AND move_date IS NOT NULL AND lg_row_active(lg_row_id) GROUP BY 1, 2`).catch(() => []),
    prisma.$queryRaw<{ m: string; n: number; ok: number }[]>(sql`SELECT to_char(dispatch_date, 'YYYY-MM') AS m, count(*)::int AS n, count(*) FILTER (WHERE eff_po IS NOT NULL)::int AS ok
      FROM lg_v_dispatch WHERE dispatch_date IS NOT NULL AND lg_row_active(lg_row_id) GROUP BY 1`).catch(() => []),
  ]);
  const by = new Map<string, MovementMonth>();
  const at = (m: string) => {
    const x = by.get(m) ?? { month: m, mt: {}, bills: 0, billsMapped: 0, dispatchLines: 0, dispatchMapped: 0 };
    by.set(m, x);
    return x;
  };
  for (const r of mv) at(r.m).mt[r.t] = r.mt ?? 0;
  for (const r of dp) Object.assign(at(r.m), { dispatchLines: r.n, dispatchMapped: r.ok });
  for (const r of d.rows) {
    const x = at(r.date.slice(0, 7));
    x.bills++;
    if (r.state !== 'PENDING') x.billsMapped++;
  }
  return [...by.values()].sort((a, b) => b.month.localeCompare(a.month));
}
