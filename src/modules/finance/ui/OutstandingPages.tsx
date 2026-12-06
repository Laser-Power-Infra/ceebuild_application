'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Kpi } from '@/components/ServerTable';
import { payablesAction, receivablesAction } from '@/app/actions/finance';
import { AGE_BUCKETS } from '@/lib/finance/ageing';
import { drillHref } from '@/lib/ui/drill';
import { Card } from '@/modules/rm/ui/parts';
import type { AgeingView, PayableRow, PayablesSummary, ReceivablesSummary } from '../types';
import { FinanceHeader, Missing, Table, rs } from './parts';

/** Ageing tiles; each opens exactly its bills (/drill/outstanding, same T10 / T11 rows as the summary). */
function Ageing({ a, side }: { a: AgeingView; side: 'rec' | 'pay' }) {
  const from = side === 'pay' ? '/finance/payables' : '/finance/receivables';
  const h = (f: string) => drillHref('outstanding', from, { side, f });
  return (
    <div className="flex flex-wrap gap-3">
      <Kpi label="Total" value={rs(a.total)} href={h('total')} />
      <Kpi label="Overdue" value={rs(a.overdue)} tone={a.overdue > 0 ? 'red' : undefined} href={h('overdue')} />
      {AGE_BUCKETS.map((b) => <Kpi key={b} label={`${b} days`} value={rs(a.buckets[b])} tone={b === '>90' && a.buckets[b] > 0 ? 'red' : undefined} href={h(b)} />)}
    </div>
  );
}

const orderLink = (orderId: number | null, po: string | null) => (orderId ? <Link className="text-blue-700 underline" href={`/finance/orders/${orderId}`}>{po}</Link> : <span className="text-slate-400">{po ?? '–'}</span>);
const billLink = (href: string | null, ref: string) => (href ? <Link className="text-blue-700 underline" href={href}>{ref}</Link> : ref);

/** Finance → Receivables (Tally T10, latest as-on): client-wise, order-wise, bills with ageing. */
export function ReceivablesPage({ tallyLine }: { tallyLine?: React.ReactNode } = {}) {
  const [d, setD] = useState<ReceivablesSummary | null>(null);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => {
    void receivablesAction().then((r) => (r.success ? setD(r.data) : setError(r.error)));
  }, []);
  const rows = useMemo(() => (d?.rows ?? []).filter((r) => !q || `${r.party} ${r.billRef} ${r.poNumber ?? ''}`.toLowerCase().includes(q.toLowerCase())), [d, q]);
  const header = <FinanceHeader title="Receivables" sub={`Bills outstanding from clients (Tally T10${d?.asOnDate ? `, as on ${d.asOnDate}` : ''}). Overdue = days past due; ageing on bill date.`} active="/finance/receivables" tallyLine={tallyLine} />;
  if (!d) return <div className="flex flex-col gap-4">{header}<p className="text-sm text-slate-600">{error || 'Loading…'}</p></div>;
  if (!d.loaded) return <div className="flex flex-col gap-4">{header}<Missing reports={['T10']} /><p className="text-sm text-slate-600">– Invoices typed in the app are on <Link className="text-blue-700 underline" href="/billing">Billing &amp; Collection</Link>.</p></div>;
  return (
    <div className="flex flex-col gap-4">
      {header}
      <Ageing a={d.ageing} side="rec" />
      <Card title="Client-wise">
        <Table head={['Client', 'Outstanding', 'Overdue', 'Retention held', 'Bills']}>
          {d.byClient.map((c) => (
            <tr key={c.client} className="border-t border-slate-100">
              <td className="px-2 py-1">{c.client}</td>
              <td className="px-2 text-right tabular-nums">{rs(c.amount)}</td>
              <td className={`px-2 text-right tabular-nums ${c.overdue > 0 ? 'text-rose-700' : ''}`}>{rs(c.overdue)}</td>
              <td className="px-2 text-right tabular-nums">{rs(c.retention)}</td>
              <td className="px-2 text-right">{c.bills}</td>
            </tr>
          ))}
        </Table>
      </Card>
      <Card title="Order-wise">
        <Table head={['Order (PO)', 'Client', 'Outstanding', 'Overdue']}>
          {d.byOrder.map((o) => (
            <tr key={`${o.orderId}-${o.client}`} className="border-t border-slate-100">
              <td className="px-2 py-1">{orderLink(o.orderId, o.poNumber)}</td>
              <td className="px-2">{o.client}</td>
              <td className="px-2 text-right tabular-nums">{rs(o.amount)}</td>
              <td className={`px-2 text-right tabular-nums ${o.overdue > 0 ? 'text-rose-700' : ''}`}>{rs(o.overdue)}</td>
            </tr>
          ))}
        </Table>
      </Card>
      <Card title={`Bills (${d.rows.length})`} actions={<input aria-label="Search bills" className="rounded border border-slate-300 px-2 py-1 text-xs" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} />}>
        <Table head={['Invoice', 'Client', 'Order', 'Bill date', 'Amount', 'Due', 'Overdue days', 'Age', 'Retention', 'Expected collection']}>
          {rows.map((r) => (
            <tr key={r.id} className="border-t border-slate-100">
              <td className="px-2 py-1">{billLink(r.href, r.billRef)}</td>
              <td className="px-2">{r.party}</td>
              <td className="px-2">{orderLink(r.orderId, r.poNumber)}</td>
              <td className="whitespace-nowrap px-2">{r.billDate ?? ''}</td>
              <td className="px-2 text-right tabular-nums">{rs(r.amount)}</td>
              <td className="whitespace-nowrap px-2">{r.dueDate ?? ''}</td>
              <td className={`px-2 text-right ${r.overdueDays > 0 ? 'font-semibold text-rose-700' : ''}`}>{r.overdueDays || ''}</td>
              <td className="px-2">{r.bucket}</td>
              <td className="px-2 text-right tabular-nums">{rs(r.retention)}</td>
              <td className="whitespace-nowrap px-2">{r.expectedCollection ?? ''}</td>
            </tr>
          ))}
        </Table>
      </Card>
    </div>
  );
}

function PayTable({ rows }: { rows: PayableRow[] }) {
  return (
    <Table head={['Bill', 'Party', 'Order', 'Our PO ref', 'Bill date', 'Amount', 'Due', 'Overdue days', 'Age']}>
      {rows.map((r) => (
        <tr key={r.id} className="border-t border-slate-100">
          <td className="px-2 py-1">{billLink(r.href, r.billRef)}</td>
          <td className="px-2">{r.party}</td>
          <td className="px-2">{orderLink(r.orderId, r.poNumber)}</td>
          <td className="px-2">{r.supplierPoRef ?? ''}</td>
          <td className="whitespace-nowrap px-2">{r.billDate ?? ''}</td>
          <td className="px-2 text-right tabular-nums">{rs(r.amount)}</td>
          <td className="whitespace-nowrap px-2">{r.dueDate ?? ''}</td>
          <td className={`px-2 text-right ${r.overdueDays > 0 ? 'font-semibold text-rose-700' : ''}`}>{r.overdueDays || ''}</td>
          <td className="px-2">{r.bucket}</td>
        </tr>
      ))}
    </Table>
  );
}

/** Finance → Payables (Tally T11, latest as-on): grouped by party type, next 7 days due separately. */
export function PayablesPage({ tallyLine }: { tallyLine?: React.ReactNode } = {}) {
  const [d, setD] = useState<PayablesSummary | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    void payablesAction().then((r) => (r.success ? setD(r.data) : setError(r.error)));
  }, []);
  const header = <FinanceHeader title="Payables" sub={`Bills we owe (Tally T11${d?.asOnDate ? `, as on ${d.asOnDate}` : ''}), grouped by party type from the vendor master.`} active="/finance/payables" tallyLine={tallyLine} />;
  if (!d) return <div className="flex flex-col gap-4">{header}<p className="text-sm text-slate-600">{error || 'Loading…'}</p></div>;
  if (!d.loaded) return <div className="flex flex-col gap-4">{header}<Missing reports={['T11']} /><p className="text-sm text-slate-600">–</p></div>;
  return (
    <div className="flex flex-col gap-4">
      {header}
      <Ageing a={d.ageing} side="pay" />
      <Card title={`Due in the next 7 days (${d.next7.length}, Rs ${rs(d.next7.reduce((a, r) => a + r.amount, 0))})`}>
        {d.next7.length ? <PayTable rows={d.next7} /> : <p className="text-sm text-slate-600">Nothing due in the next 7 days.</p>}
      </Card>
      {d.byGroup.filter((g) => g.bills > 0).map((g) => (
        <Card key={g.group} title={`${g.label} – Rs ${rs(g.amount)}${g.overdue > 0 ? ` (overdue Rs ${rs(g.overdue)})` : ''}`}>
          <PayTable rows={d.rows.filter((r) => r.group === g.group)} />
        </Card>
      ))}
    </div>
  );
}
