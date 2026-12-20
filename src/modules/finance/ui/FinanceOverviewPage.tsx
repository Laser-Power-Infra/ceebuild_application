'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Kpi } from '@/components/ServerTable';
import { financeOverviewAction, orderCostRemarksAction } from '@/app/actions/finance';
import type { CostRemark } from '@/modules/finance/server/costRemarks';
import { drillHref } from '@/lib/ui/drill';
import { Card } from '@/modules/rm/ui/parts';
import type { RollUpRow } from '@/lib/finance/profit';
import type { FinanceOverview } from '../types';
import { FinanceHeader, FlagBadge, Missing, Table, pct, rs } from './parts';

function RollUp({ title, rows }: { title: string; rows: RollUpRow[] }) {
  return (
    <Card title={title}>
      <Table head={['', 'Revenue (billed)', 'Cost (dispatched qty)', 'Profit', 'VA %', 'Share of profit', 'Orders']}>
        {rows.map((r) => (
          <tr key={r.key} className="border-t border-slate-100">
            <td className="px-2 py-1 font-medium">{r.key}</td>
            <td className="px-2 text-right tabular-nums">{rs(r.revenue)}</td>
            <td className="px-2 text-right tabular-nums">{rs(r.cost)}</td>
            <td className={`px-2 text-right tabular-nums ${r.profit < 0 ? 'text-rose-700' : ''}`}>{rs(r.profit)}</td>
            <td className="px-2 text-right">{pct(r.vaPct)}</td>
            <td className="px-2 text-right">{pct(r.sharePct)}</td>
            <td className="px-2 text-right">{r.orders}</td>
          </tr>
        ))}
      </Table>
    </Card>
  );
}

/** Finance → Profit: every order's revenue / cost / profit, roll-ups and month-wise trend (Puja 01-12-2026). */
export function FinanceOverviewPage({ tallyLine }: { tallyLine?: React.ReactNode } = {}) {
  const [d, setD] = useState<FinanceOverview | null>(null);
  const [remarks, setRemarks] = useState<Record<number, CostRemark[]>>({});
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => {
    void financeOverviewAction().then((r) => (r.success ? setD(r.data) : setError(r.error)));
    void orderCostRemarksAction().then((r) => r.success && setRemarks(r.data));
  }, []);
  const orders = useMemo(() => (d?.orders ?? []).filter((o) => !q || `${o.poNumber} ${o.client ?? ''} ${o.project ?? ''}`.toLowerCase().includes(q.toLowerCase())), [d, q]);
  const header = <FinanceHeader title="Finance – profit" sub="Revenue, actual cost to date, earned and projected profit per order, from Tally (T01 / T05 / T06 / T09 / T14) and the app's production entries." active="/finance" tallyLine={tallyLine} />;
  if (!d) return <div className="flex flex-col gap-4">{header}<p className="text-sm text-slate-600">{error || 'Loading…'}</p></div>;
  const company = d.rollups?.company[0] ?? null;
  const sum = (f: (o: FinanceOverview['orders'][number]) => number | null) => {
    const xs = d.orders.map(f);
    return xs.some((x) => x === null) ? null : xs.reduce<number>((a, x) => a + (x ?? 0), 0);
  };
  return (
    <div className="flex flex-col gap-4">
      {header}
      <Missing reports={d.tallyMissing} />
      <div className="flex flex-wrap gap-3">
        {/* Tile rule (Puja 06-12-2026): each tile opens its orders (/drill/fin-orders, same getFinanceOverview rows). */}
        <Kpi label="PO value (open + closed)" value={rs(sum((o) => o.poValue ?? 0))} href={drillHref('fin-orders', '/finance', { v: 'poValue' })} />
        <Kpi label="Billed (Tally T01)" value={rs(sum((o) => o.billed))} href={drillHref('fin-orders', '/finance', { v: 'billed' })} />
        <Kpi label="Collected (Tally T09)" value={rs(sum((o) => o.collected))} href={drillHref('fin-orders', '/finance', { v: 'collected' })} />
        <Kpi label="Earned profit" value={rs(company?.profit ?? null)} tone={company && company.profit < 0 ? 'red' : undefined} href={drillHref('fin-orders', '/finance', { v: 'profit' })} />
        <Kpi label="VA % achieved" value={pct(company?.vaPct ?? null)} tone={company?.vaPct !== null && company?.vaPct !== undefined && company.vaPct < d.minVaPct ? 'red' : undefined} href={drillHref('fin-orders', '/finance', { v: 'va' })} />
      </div>
      <Card title="Tally data loaded">
        <div className="flex flex-wrap gap-2 text-xs">
          {d.tally.map((t) => (
            <Link key={t.code} href={`/finance/tally?table=${encodeURIComponent(t.code)}`} className={`rounded-lg border px-2 py-1 ${t.rows ? 'border-emerald-300 bg-emerald-50' : 'border-amber-300 bg-amber-50'}`}>
              <b>{t.code}</b> {t.label}: {t.rows ? `${t.rows.toLocaleString('en-IN')} rows, ${t.from} → ${t.to}` : 'not loaded'}
            </Link>
          ))}
        </div>
      </Card>
      {d.rollupNote && <p className="text-xs text-slate-600">{d.rollupNote}</p>}
      {d.rollups && (
        <>
          <RollUp title="Company total" rows={d.rollups.company} />
          <RollUp title="By client" rows={d.rollups.client} />
          <RollUp title="By project (all its POs)" rows={d.rollups.project} />
        </>
      )}
      <Card title="Month-wise trend (Tally billed / collected, cost incurred)">
        {d.trend.length === 0 ? (
          <p className="text-sm text-slate-600">– (no Tally vouchers or cost entries matched to orders yet)</p>
        ) : (
          <Table head={['Month', 'Billed', 'Cost incurred', 'Billed − cost', 'Collected']}>
            {d.trend.map((m) => (
              <tr key={m.month} className="border-t border-slate-100">
                <td className="px-2 py-1">{m.month}</td>
                <td className="px-2 text-right tabular-nums">{rs(m.billed)}</td>
                <td className="px-2 text-right tabular-nums">{rs(m.cost)}</td>
                <td className={`px-2 text-right tabular-nums ${m.profit < 0 ? 'text-rose-700' : ''}`}>{rs(m.profit)}</td>
                <td className="px-2 text-right tabular-nums">{rs(m.collected)}</td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
      <Card title={`Orders (${d.orders.length})`} actions={<input aria-label="Search orders" className="rounded border border-slate-300 px-2 py-1 text-xs" placeholder="Search PO / client / project" value={q} onChange={(e) => setQ(e.target.value)} />}>
        <Table head={['PO', 'Client', 'Project', 'PO value', 'Billed', 'Collected', 'Actual cost', 'Interest', 'Bank / BG / LC', 'Earned profit', 'Projected profit', 'VA quoted', 'VA actual', 'Flag', 'Where extra cost came', 'App estimate net']}>
          {orders.map((o) => (
            <tr key={o.orderId} className="border-t border-slate-100">
              <td className="whitespace-nowrap px-2 py-1"><Link className="text-blue-700 underline" href={`/finance/orders/${o.orderId}`}>{o.poNumber}</Link></td>
              <td className="px-2">{o.client ?? ''}</td>
              <td className="px-2">{o.project ?? ''}</td>
              <td className="px-2 text-right tabular-nums">{rs(o.poValue)}</td>
              <td className="px-2 text-right tabular-nums">{rs(o.billed)}</td>
              <td className="px-2 text-right tabular-nums">{rs(o.collected)}</td>
              <td className="px-2 text-right tabular-nums" title={o.actualCost === null ? `Known so far Rs ${rs(o.knownCost)}` : undefined}>{rs(o.actualCost)}</td>
              <td className="px-2 text-right tabular-nums">{rs(o.interestToDate)}</td>
              <td className="px-2 text-right tabular-nums" title="Bank / BG / LC charges + actual interest allocated to the order (Accounts → Banking); included in actual cost">{rs(o.bankCharges)}</td>
              <td className={`px-2 text-right tabular-nums ${(o.earnedProfit ?? 0) < 0 ? 'text-rose-700' : ''}`}>{rs(o.earnedProfit)}</td>
              <td className={`px-2 text-right tabular-nums ${(o.projectedProfit ?? 0) < 0 ? 'text-rose-700' : ''}`}>{rs(o.projectedProfit)}</td>
              <td className="px-2 text-right">{pct(o.quotedVaPct)}</td>
              <td className="px-2 text-right">{pct(o.earnedVaPct ?? o.projectedVaPct)}</td>
              <td className="px-2"><FlagBadge flag={o.flag} /></td>
              <td className="px-2 text-xs">{(remarks[o.orderId] ?? []).map((r, i) => <span key={i} className={`mr-1 inline-block rounded px-1 ${r.tone === 'red' ? 'bg-rose-50 text-rose-700' : 'bg-amber-50 text-amber-800'}`}><b>{r.stage}</b> {r.text}</span>)}{(remarks[o.orderId] ?? []).length ? null : <span className="text-slate-400">–</span>}</td>
              <td className="px-2 text-right tabular-nums text-slate-500" title="The app's PO cost-progress estimate (Costing Master rates on app entries) – not Tally">{rs(o.appNet)}</td>
            </tr>
          ))}
        </Table>
      </Card>
    </div>
  );
}
