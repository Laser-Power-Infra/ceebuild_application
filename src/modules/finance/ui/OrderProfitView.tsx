'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Kpi } from '@/components/ServerTable';
import { orderProfitAction } from '@/app/actions/finance';
import { Card } from '@/modules/rm/ui/parts';
import type { DrillItem, OrderProfit } from '../types';
import { FlagBadge, Missing, Money, Table, pct, rs } from './parts';

function Items({ items }: { items: DrillItem[] }) {
  if (!items.length) return null;
  return (
    <Table head={['Date', 'Entry', 'Party', 'Kg', 'Rs', 'Working', 'Source']}>
      {items.map((x, i) => (
        <tr key={`${x.ref}-${i}`} className="border-t border-slate-100">
          <td className="whitespace-nowrap px-2 py-0.5">{x.date}</td>
          <td className="px-2">{x.href ? <Link className="text-blue-700 underline" href={x.href}>{x.ref}</Link> : x.ref}</td>
          <td className="px-2">{x.party ?? ''}</td>
          <td className="px-2 text-right tabular-nums">{x.kg === null ? '' : Math.round(x.kg).toLocaleString('en-IN')}</td>
          <td className="px-2 text-right tabular-nums">{rs(x.amount)}</td>
          <td className="px-2 text-slate-500">{x.note ?? ''}</td>
          <td className="px-2 text-slate-500">{x.source}</td>
        </tr>
      ))}
    </Table>
  );
}

/** Compact "profit now" block for the order Overview: cost incurred, interest, net profit, receivable vs payable. */
export function OrderProfitStrip({ orderId }: { orderId: number }) {
  const [p, setP] = useState<OrderProfit | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    void orderProfitAction(orderId).then((r) => (r.success ? setP(r.data) : setError(r.error)));
  }, [orderId]);
  if (!p) return error ? <p className="text-xs text-slate-500">Finance: {error}</p> : null;
  return (
    <Card title={<span>Finance – profit now <Link className="ml-2 text-xs font-normal text-blue-700 underline" href={`/finance/orders/${orderId}`}>details</Link></span>}>
      <div className="flex flex-wrap gap-3">
        <Kpi label="Cost incurred to date" value={<Money value={p.actualCost} note={p.actualCost === null ? `known Rs ${rs(p.knownCost)}` : null} />} />
        <Kpi label="Interest to date" value={rs(p.interestToDate)} />
        <Kpi label="Net profit now (earned)" value={rs(p.earnedProfit)} tone={p.earnedProfit !== null && p.earnedProfit < 0 ? 'red' : undefined} />
        <Kpi label="Projected profit" value={rs(p.projectedProfit)} />
        <Kpi label="VA quoted / actual" value={`${pct(p.quotedVaPct)} / ${pct(p.earnedVaPct ?? p.projectedVaPct)}`} tone={p.flag === 'RED' ? 'red' : p.flag === 'AMBER' ? 'amber' : undefined} />
        <Kpi label="Receivable (T10)" value={rs(p.receivable.value)} />
        <Kpi label="Payables booked (T11)" value={rs(p.payable.value)} />
      </div>
      {p.tallyMissing.length > 0 && <p className="mt-2 text-[11px] text-amber-800">Tally {p.tallyMissing.join(', ')} not loaded. App estimate (PO cost progress, not Tally): cost Rs {rs(p.appEstimate.costToDate)}, interest Rs {rs(p.appEstimate.interestToDate)}, net Rs {rs(p.appEstimate.net)}.</p>}
    </Card>
  );
}

/** Finance → order: revenue, every cost head with its drill-down, interest, earned / projected profit, VA. */
export function OrderProfitView({ orderId }: { orderId: number }) {
  const [p, setP] = useState<OrderProfit | null>(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => {
    void orderProfitAction(orderId).then((r) => (r.success ? setP(r.data) : setError(r.error)));
  }, [orderId]);
  if (!p) return <p className="text-sm text-slate-600">{error || 'Loading…'}</p>;
  const toggle = (k: string) => setOpen(open === k ? null : k);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <Link href="/finance" className="text-xs text-blue-700 underline">← Finance</Link>
        <h1 className="text-lg font-bold">
          <Link className="underline" href={`/orders/${p.orderId}`}>{p.poNumber}</Link> · {p.client ?? ''}{p.project ? ` · ${p.project}` : ''}
        </h1>
        <FlagBadge flag={p.flag} />
      </div>
      <Missing reports={p.tallyMissing} extra={p.incomplete} />
      <div className="flex flex-wrap gap-3">
        <Kpi label="PO value (basic)" value={rs(p.poValue)} />
        <Kpi label="Billed (T01)" value={<Money value={p.billed.value} note={p.billed.note} />} onClick={() => toggle('BILLED')} active={open === 'BILLED'} />
        <Kpi label="Collected (T09)" value={<Money value={p.collected.value} note={p.collected.note} />} onClick={() => toggle('COLLECTED')} active={open === 'COLLECTED'} />
        <Kpi label="Actual cost to date" value={<Money value={p.actualCost} note={p.actualCost === null ? `known Rs ${rs(p.knownCost)}` : null} />} />
        <Kpi label="Estimate to complete" value={rs(p.estimateToComplete)} />
        <Kpi label="Earned profit" value={rs(p.earnedProfit)} tone={p.earnedProfit !== null && p.earnedProfit < 0 ? 'red' : undefined} />
        <Kpi label="Projected profit" value={rs(p.projectedProfit)} tone={p.projectedProfit !== null && p.projectedProfit < 0 ? 'red' : undefined} />
        <Kpi label="VA quoted" value={pct(p.quotedVaPct)} />
        <Kpi label="VA earned / projected" value={`${pct(p.earnedVaPct)} / ${pct(p.projectedVaPct)}`} tone={p.flag === 'RED' ? 'red' : p.flag === 'AMBER' ? 'amber' : undefined} />
      </div>
      {open === 'BILLED' && <Card title="Sales vouchers (T01)"><Items items={p.billedItems} /></Card>}
      {open === 'COLLECTED' && <Card title="Receipts (T09)"><Items items={p.collectedItems} /></Card>}
      <Card title="Actual cost to date (click a head for the vouchers / entries behind it)">
        <Table head={['Head', 'Rs', 'Source', 'Note']}>
          {p.heads.map((h) => (
            <tr key={h.key} className="border-t border-slate-100 align-top">
              <td className="px-2 py-1">
                {h.items.length ? <button type="button" className="text-left text-blue-700 underline" onClick={() => toggle(h.key)}>{h.label}</button> : h.label}
                {open === h.key && <div className="mt-2"><Items items={h.items} /></div>}
              </td>
              <td className="px-2 text-right tabular-nums">{rs(h.amount)}</td>
              <td className="px-2 text-slate-500">{h.source}</td>
              <td className="px-2 text-amber-800">{h.note ?? ''}</td>
            </tr>
          ))}
          <tr className="border-t-2 border-slate-300 font-semibold">
            <td className="px-2 py-1">Total</td>
            <td className="px-2 text-right tabular-nums">{rs(p.actualCost)}</td>
            <td className="px-2" colSpan={2}>{p.actualCost === null ? `incomplete – known so far Rs ${rs(p.knownCost)}` : ''}</td>
          </tr>
        </Table>
      </Card>
      <Card title="Working">
        <ul className="list-disc pl-5 text-xs text-slate-700">
          <li>Kg planned {rs(p.kg.planned)} · produced {rs(p.kg.produced)} · dispatched {rs(p.kg.dispatched)}</li>
          <li>Cost of dispatched qty = projected cost {rs(p.projectedCost)} × dispatched / planned kg = {rs(p.costOfDispatched)}</li>
          <li>Earned profit = billed {rs(p.billed.value)} − cost of dispatched {rs(p.costOfDispatched)} = {rs(p.earnedProfit)}</li>
          <li>Projected profit = PO value {rs(p.poValue)} − (actual {rs(p.actualCost)} + estimate to complete {rs(p.estimateToComplete)}) = {rs(p.projectedProfit)}</li>
          <li>VA % = (sales − total cost) / total cost; red below the minimum {p.minVaPct} %, amber below the quoted VA.</li>
          <li>Interest collection date: {p.collection.date} ({p.collection.basis}).</li>
          <li>Receivable from the client (T10) {rs(p.receivable.value)}{p.receivable.note ? ` – ${p.receivable.note}` : ''} · payables booked to the order (T11) {rs(p.payable.value)}{p.payable.note ? ` – ${p.payable.note}` : ''}</li>
          <li className="text-slate-500">App estimate (PO cost progress on Costing Master rates, not Tally): cost to date Rs {rs(p.appEstimate.costToDate)}, interest Rs {rs(p.appEstimate.interestToDate)}, net Rs {rs(p.appEstimate.net)} ({pct(p.appEstimate.netPct)}).</li>
        </ul>
      </Card>
      {p.trend.length > 0 && (
        <Card title="Month-wise">
          <Table head={['Month', 'Billed', 'Cost incurred', 'Billed − cost', 'Collected']}>
            {p.trend.map((m) => (
              <tr key={m.month} className="border-t border-slate-100">
                <td className="px-2 py-1">{m.month}</td>
                <td className="px-2 text-right tabular-nums">{rs(m.billed)}</td>
                <td className="px-2 text-right tabular-nums">{rs(m.cost)}</td>
                <td className="px-2 text-right tabular-nums">{rs(m.profit)}</td>
                <td className="px-2 text-right tabular-nums">{rs(m.collected)}</td>
              </tr>
            ))}
          </Table>
        </Card>
      )}
    </div>
  );
}
