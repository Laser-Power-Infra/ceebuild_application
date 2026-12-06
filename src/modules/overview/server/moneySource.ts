import 'server-only';
import { cache } from 'react';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { getReceivablesSummary } from '@/modules/finance/server/outstanding';

// One money source for the Control Tower (Puja 06-12-2026: the Outstanding tile said Rs 5,15,88,724, the summary line
// Rs 2,57,66,199 and Collected 0). Tally is the books: receivable = T10 (as on its date), billed = T01 sales,
// collected = T09 receipts, both from the first Tally voucher loaded. App invoices / collections are used only when
// Tally is not loaded – and then the figures say so.

const sql = Prisma.sql;

export interface MoneyHeadline {
  source: 'Tally' | 'App';
  /** Tally T10 "as on" date (receivable); null for app data. */
  asOn: string | null;
  /** First voucher date of T01 / T09 (billed / collected are "since" this date). */
  from: string | null;
  billed: number | null;
  /** MT on the Tally sales lines billed in kg / MT (set / no. lines carry no weight). */
  billedMt: number | null;
  collected: number | null;
  outstanding: number;
  overdue: number;
  /** T10 amount per app order (order not matched = key 0). */
  byOrder: Map<number, number>;
  unmatched: number;
  note: string;
}

export const tallyMoney = cache(async (): Promise<MoneyHeadline | null> => {
  const rec = await getReceivablesSummary();
  if (!rec.loaded) return null;
  const [sales, receipts] = await Promise.all([
    prisma
      .$queryRaw<{ amt: number | null; lo: Date | null }[]>(sql`SELECT sum(v.t)::float AS amt, min(v.d) AS lo FROM (
        SELECT guid, min(voucher_date) AS d, coalesce(max(voucher_total), sum(coalesce(taxable_value, 0) + coalesce(tax_amount, 0))) AS t
        FROM tl_sales GROUP BY guid) v`)
      .catch(() => []),
    prisma.$queryRaw<{ amt: number | null; lo: Date | null }[]>(sql`SELECT sum(amount)::float AS amt, min(voucher_date) AS lo FROM tl_receipts`).catch(() => []),
  ]);
  const [mt] = await prisma
    .$queryRaw<{ mt: number | null }[]>(sql`SELECT sum(CASE WHEN upper(coalesce(uom, '')) IN ('KG', 'KGS') THEN qty / 1000
        WHEN upper(coalesce(uom, '')) IN ('MT', 'MTS', 'TON', 'TONS', 'TONNE', 'TONNES') THEN qty END)::float AS mt FROM tl_sales`)
    .catch(() => [{ mt: null }]);
  const byOrder = new Map<number, number>();
  let unmatched = 0;
  for (const o of rec.byOrder) {
    if (o.orderId) byOrder.set(o.orderId, (byOrder.get(o.orderId) ?? 0) + o.amount);
    else unmatched += o.amount;
  }
  const d = (x: Date | null | undefined) => (x ? x.toISOString().slice(0, 10) : null);
  const from = [d(sales[0]?.lo), d(receipts[0]?.lo)].filter(Boolean).sort()[0] ?? null;
  return {
    source: 'Tally',
    asOn: rec.asOnDate,
    from,
    billed: sales[0]?.amt ?? null,
    billedMt: mt?.mt ?? null,
    collected: receipts[0]?.amt ?? null,
    outstanding: rec.ageing.total,
    overdue: rec.ageing.overdue,
    byOrder,
    unmatched,
    note: `Tally: receivable T10 as on ${rec.asOnDate}; billed T01 / collected T09 since ${from ?? '–'}`,
  };
});
