'use client';

import { useCallback, useEffect, useState } from 'react';
import { entryMachinesAction, listEntriesAction } from '@/app/actions/dailyPlan';
import { dailyOptionsAction } from '@/app/actions/dailyProduction';
import { MANUAL_LABEL, SOURCE_LABELS, type EntrySource } from '@/lib/planning/dailyEntry';
import type { EntryList, EntryMachine } from '../dailyPlanTypes';
import { EntryDeleteCell, useEntryDeleteStates } from '@/modules/stores/ui/EntryDelete';

// Production entry list (Puja build guide 01-12-2026 msg 3, outputs): filter by date range, machine and
// order; pieces + MT per machine per day; done vs pending per mark of the order; Excel export. Reads the
// card-based production_entry table and, for the same range, the earlier daily entries.

const today = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
const field = 'h-10 rounded border border-slate-300 bg-white px-2 text-sm';
const kg = (v: number | null) => (v === null ? '–' : v.toLocaleString('en-IN', { maximumFractionDigits: 1 }));
const STATUS: Record<string, string> = { CARD: 'Card', MANUAL: MANUAL_LABEL, MAPPED: 'Mapped', OTHER: 'Other (not planned)' };

export function EntryListPage() {
  const [f, setF] = useState({ from: today(), to: today(), machineId: '', orderId: '' });
  const [machines, setMachines] = useState<EntryMachine[]>([]);
  const [orders, setOrders] = useState<{ id: number; poNumber: string; client: string }[]>([]);
  const [data, setData] = useState<EntryList | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    void entryMachinesAction().then((r) => r.success && setMachines(r.data));
    void dailyOptionsAction().then((r) => r.success && setOrders(r.data.orders));
  }, []);
  const load = useCallback(() => void listEntriesAction(f).then((r) => (r.success ? (setData(r.data), setErr(null)) : setErr(r.error))), [f]);
  useEffect(load, [load]);
  // Entry delete with Admin approval (Puja 07-12-2026): card-based entries only.
  const del = useEntryDeleteStates('PROD_ENTRY', data ? data.rows.filter((r) => r.origin === 'CARD').map((r) => r.id) : []);
  const qs = new URLSearchParams({ from: f.from, to: f.to, ...(f.machineId ? { machineId: f.machineId } : {}), ...(f.orderId ? { orderId: f.orderId } : {}) }).toString();
  const total = data ? { pcs: data.rows.reduce((a, r) => a + r.qty, 0), mt: data.totals.reduce((a, t) => a + t.mt, 0) } : null;

  return (
    <div className="mx-auto max-w-7xl space-y-3 p-3 text-slate-900">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="mr-auto text-xl font-bold">Production entries</h1>
        <a className="text-sm text-blue-700 underline" href="/production/daily">Production Entry</a>
        <a className="text-sm text-blue-700 underline" href="/production/daily/map">To be mapped{data?.unmapped ? ` (${data.unmapped})` : ''}</a>
      </div>
      <div className="flex flex-wrap items-end gap-2 rounded border bg-white p-2 text-sm">
        <label>From<br /><input type="date" className={field} value={f.from} onChange={(e) => setF({ ...f, from: e.target.value || today() })} /></label>
        <label>To<br /><input type="date" className={field} value={f.to} onChange={(e) => setF({ ...f, to: e.target.value || f.from })} /></label>
        <label>Machine<br />
          <select className={field} value={f.machineId} onChange={(e) => setF({ ...f, machineId: e.target.value })}>
            <option value="">All machines</option>
            {machines.map((m) => <option key={m.id} value={m.id}>{m.code} – {m.opLabel}</option>)}
          </select>
        </label>
        <label>Order<br />
          <select className={field} value={f.orderId} onChange={(e) => setF({ ...f, orderId: e.target.value })}>
            <option value="">All orders</option>
            {orders.map((o) => <option key={o.id} value={o.id}>{o.poNumber} – {o.client}</option>)}
          </select>
        </label>
        <a className="h-10 rounded bg-green-700 px-3 py-2 font-semibold text-white" href={`/api/production/entries/export?${qs}`}>Excel</a>
        {total && <span className="ml-auto text-slate-600">{data!.rows.length} entries · {total.pcs} pcs · {total.mt.toFixed(3)} MT</span>}
      </div>
      {err && <div className="rounded bg-red-50 p-2 text-sm text-red-800">{err}</div>}
      {data && (
        <>
          <section className="rounded border bg-white p-2">
            <h2 className="mb-1 text-sm font-semibold">Pieces and MT per machine per day</h2>
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-left"><tr><th className="p-1">Date</th><th>Machine</th><th>Entries</th><th>Pieces</th><th>MT</th></tr></thead>
              <tbody>{data.totals.map((t) => <tr key={`${t.date}|${t.machineCode}`} className="border-t"><td className="p-1">{t.date}</td><td className="font-semibold">{t.machineCode}</td><td>{t.entries}</td><td>{t.pieces}</td><td>{t.mt.toFixed(3)}{t.kgMissing && <span className="ml-1 text-amber-700" title="Some entries have no weight (no unit weight / kg per m)">*</span>}</td></tr>)}</tbody>
            </table>
          </section>
          {data.marks && (
            <section className="rounded border bg-white p-2">
              <h2 className="mb-1 text-sm font-semibold">Done vs pending per mark (production cards)</h2>
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-left"><tr><th className="p-1">Mark</th><th>Section</th><th>Required</th><th>Stages: done / balance</th></tr></thead>
                <tbody>{data.marks.map((m) => <tr key={m.markNo} className="border-t"><td className="p-1 font-semibold">{m.markNo}</td><td>{m.section}</td><td>{m.required}</td><td>{m.stages.map((s) => `${s.label} ${s.doneNos} / ${s.balanceNos}`).join(' · ')}</td></tr>)}</tbody>
              </table>
            </section>
          )}
          {data.oldProgress && data.oldProgress.length > 0 && (
            <details className="rounded border bg-white p-2 text-xs">
              <summary className="cursor-pointer text-sm font-semibold">Cutting vs BOM per mark (all cutting entries of the order)</summary>
              <table className="w-full">
                <thead className="bg-slate-50 text-left"><tr><th className="p-1">Mark</th><th>Section</th><th>Length</th><th>BOM qty</th><th>Cut</th><th>Pending</th><th>Manual (to be mapped)</th></tr></thead>
                <tbody>{data.oldProgress.map((p) => <tr key={p.markNo} className="border-t"><td className="p-1">{p.markNo}</td><td>{p.sectionKey}</td><td>{p.lengthMm}</td><td>{p.required}</td><td>{p.done}</td><td>{p.pending}</td><td>{p.manual || ''}</td></tr>)}</tbody>
              </table>
            </details>
          )}
          <section className="overflow-x-auto rounded border bg-white p-2">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-left"><tr><th className="p-1">Date</th><th>Shift</th><th>Machine</th><th>Op.</th><th>Card</th><th>PO</th><th>Mark</th><th>Section</th><th>mm</th><th>Pcs</th><th>Kg</th><th>Source</th><th>Operator</th><th>Status</th><th>Remark</th><th>By</th><th>Photo</th><th>Delete</th></tr></thead>
              <tbody>
                {data.rows.map((r) => (
                  <tr key={`${r.origin}${r.id}`} className={`border-t align-top ${r.status === 'MANUAL' ? 'bg-amber-50' : r.status === 'OTHER' ? 'bg-orange-50' : ''}`}>
                    <td className="p-1 whitespace-nowrap">{r.date}</td>
                    <td>{r.shift}</td>
                    <td className="font-semibold">{r.machineCode}</td>
                    <td>{r.operation}</td>
                    <td>{r.cardNo ?? (r.origin === 'OLD' ? 'earlier entry' : '')}</td>
                    <td>{r.poNumber}</td>
                    <td>{r.markNo}</td>
                    <td>{r.sectionLabel}</td>
                    <td>{r.lengthMm}</td>
                    <td>{r.qty}</td>
                    <td>{kg(r.wtKg)}</td>
                    <td>{r.source ? (SOURCE_LABELS[r.source as EntrySource] ?? r.source) : ''}</td>
                    <td>{r.operatorName}</td>
                    <td>{STATUS[r.status]}{r.mapNote && <div className="text-slate-500">{r.mapNote}</div>}{r.splitGroup && <div className="text-blue-700">split</div>}</td>
                    <td>{r.remark}</td>
                    <td>{r.enteredBy}</td>
                    <td>{r.photoKey && <a className="text-blue-700 underline" href={`/api/attachments/${encodeURIComponent(r.photoKey)}`} target="_blank" rel="noreferrer">photo</a>}</td>
                    <td>{r.origin === 'CARD' && <EntryDeleteCell kind="PROD_ENTRY" id={r.id} st={del.states?.rows[r.id]} ready={del.states?.ready ?? true} label={`${r.operation} · ${r.qty} pcs`} refresh={() => (del.reload(), load())} />}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {data.rows.length === 0 && <p className="p-2 text-sm text-slate-500">No entries in this period.</p>}
          </section>
        </>
      )}
    </div>
  );
}
