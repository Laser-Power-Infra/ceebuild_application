import 'server-only';
import { prisma } from '@/lib/prisma';

/**
 * MGT-01 working-capital 6-month trend: Tally keeps T10 / T11 (receivables / payables) as the latest
 * snapshot only, so the trend had no month-end figures. Job "wc-snapshot" (daily 23:30 IST) stores the
 * latest loaded T10 / T11 totals under the current month in wc_month_snapshots; the last run of a month is
 * its month-end figure. A month with Tally as-on snapshots inside it keeps the Tally figure (merge in the
 * management builder). Nothing is estimated: no T10 / T11 loaded = nothing stored.
 */

const monthIst = (d = new Date()) => new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 7);

async function latestTotal(model: 'rec' | 'pay') {
  const g =
    model === 'rec'
      ? await prisma.tlReceivable.groupBy({ by: ['asOnDate'], _sum: { pendingAmount: true }, orderBy: { asOnDate: 'desc' }, take: 1 })
      : await prisma.tlPayable.groupBy({ by: ['asOnDate'], _sum: { pendingAmount: true }, orderBy: { asOnDate: 'desc' }, take: 1 });
  const x = g[0];
  return x ? { asOn: x.asOnDate, total: x._sum.pendingAmount === null ? null : Number(x._sum.pendingAmount) } : null;
}

export async function captureWcSnapshot(byName = 'Scheduler (automatic)', now = new Date()) {
  const [rec, pay] = await Promise.all([latestTotal('rec'), latestTotal('pay')]);
  if (!rec && !pay) return { stored: false, reason: 'Tally T10 / T11 not loaded – nothing stored' };
  const month = monthIst(now);
  const data = { receivable: rec?.total ?? null, payable: pay?.total ?? null, recAsOn: rec?.asOn ?? null, payAsOn: pay?.asOn ?? null, capturedByName: byName, capturedAt: new Date() };
  const prev = await prisma.wcMonthSnapshot.findUnique({ where: { month } });
  await prisma.wcMonthSnapshot.upsert({ where: { month }, create: { month, ...data }, update: data });
  await prisma.editLog.create({ data: { tableName: 'wc_month_snapshots', recordId: Number(month.replace('-', '')), fieldName: prev ? 'totals' : 'ALL_FIELDS', oldValue: prev ? JSON.stringify({ receivable: prev.receivable, payable: prev.payable }) : 'NONE (New Record)', newValue: JSON.stringify({ month, receivable: data.receivable, payable: data.payable }), userName: byName } });
  return { stored: true, month, receivable: data.receivable, payable: data.payable };
}

export async function appSnapshots(): Promise<{ month: string; receivable: number | null; payable: number | null }[]> {
  const rows = await prisma.wcMonthSnapshot.findMany({ orderBy: { month: 'asc' } }).catch(() => []);
  return rows.map((r) => ({ month: r.month, receivable: r.receivable === null ? null : Number(r.receivable), payable: r.payable === null ? null : Number(r.payable) }));
}
