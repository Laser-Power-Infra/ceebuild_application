'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { PendingOrderRow } from '../types';
import { BomChip } from '@/components/BomChip';

const mt = (n: number) => n.toLocaleString('en-IN', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
const fmtDate = (s: string | null) => (s ? new Date(`${s}T00:00:00Z`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: '2-digit', timeZone: 'UTC' }) : '–');

/** "Pending orders as on date" (Puja M-list): app and legacy orders, repeats in legacy planning removed. */
export function PendingOrdersPage({ rows, asOn, all }: { rows: PendingOrderRow[]; asOn: string; all: boolean }) {
  const router = useRouter();
  const [q, setQ] = useState('');
  const [src, setSrc] = useState('');
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return rows.filter((r) => (!src || r.source.startsWith(src)) && (!s || `${r.po} ${r.client} ${r.project} ${r.stage}`.toLowerCase().includes(s)));
  }, [rows, q, src]);
  const tot = (f: (r: PendingOrderRow) => number) => shown.reduce((a, r) => a + f(r), 0);
  const go = (p: { asOn?: string; all?: boolean }) => {
    const u = new URLSearchParams({ asOn: p.asOn ?? asOn });
    if (p.all ?? all) u.set('all', '1');
    router.push(`/home/pending-orders?${u}`);
  };
  const th = 'px-3 py-2 font-semibold';
  const td = 'px-3 py-1.5';
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900">Pending orders as on {fmtDate(asOn)}</h1>
          <p className="mt-0.5 text-[13px] text-slate-500">
            App and legacy (migrated sheet) orders. Legacy planning lines repeated under several BOM sl nos (same planning no + mark + length + pieces) are counted once. Executed = Tally sales invoices mapped to the order; app dispatch entries alone are &quot;material out&quot; (checked on <a className="text-blue-700 underline" href="/dispatch/unbilled">Unbilled dispatch</a>).
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <label className="text-xs text-slate-600">
            As on{' '}
            <input type="date" defaultValue={asOn} onChange={(e) => e.target.value && go({ asOn: e.target.value })} className="h-9 rounded-md border border-slate-200 px-2 text-sm" />
          </label>
          <label className="flex items-center gap-1 text-xs text-slate-600">
            <input type="checkbox" checked={all} onChange={(e) => go({ all: e.target.checked })} /> include completed
          </label>
          <select value={src} onChange={(e) => setSrc(e.target.value)} className="h-9 rounded-md border border-slate-200 px-2 text-sm">
            <option value="">App + legacy</option>
            <option value="App">App only</option>
            <option value="Legacy">Legacy only</option>
          </select>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search PO / client / stage" className="h-9 w-56 rounded-md border border-slate-200 px-2 text-sm" />
          <a href="/home" className="inline-flex h-9 items-center rounded-md border border-slate-200 bg-white px-3 font-medium hover:bg-slate-50">
            Home
          </a>
        </div>
      </div>
      <div className="flex flex-wrap gap-3 text-sm">
        {[
          ['Orders', String(shown.length)],
          ['Planned MT', mt(tot((r) => r.plannedMt))],
          ['Executed MT (Tally)', mt(tot((r) => r.dispatchedMt))],
          ['Material out MT', mt(tot((r) => r.outMt))],
          ['Balance MT', mt(tot((r) => r.balanceMt))],
          ['Overdue orders', String(shown.filter((r) => r.daysOverdue).length)],
        ].map(([l, v]) => (
          <div key={l} className="min-w-32 rounded-xl border border-slate-200 bg-white px-4 py-2 shadow-sm">
            <div className="text-[11px] font-bold uppercase tracking-wide text-slate-500">{l}</div>
            <div className="text-lg font-semibold tabular-nums text-slate-900">{v}</div>
          </div>
        ))}
      </div>
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
        <table className="w-full text-xs">
          <thead className="bg-slate-50 text-left text-[11px] uppercase tracking-wide text-slate-500">
            <tr>
              <th className={th}>PO</th>
              <th className={th}>Client / project</th>
              <th className={th}>Source</th>
              <th className={th}>PO date</th>
              <th className={`${th} text-right`}>Planned MT</th>
              <th className={`${th} text-right`} title="Tally sales invoices mapped to the order (+ dispatches before Tally data starts)">Executed MT</th>
              <th className={`${th} text-right`} title="App dispatch entries / legacy sheet – checked against the bills on Unbilled dispatch">Material out MT</th>
              <th className={`${th} text-right`}>Balance MT</th>
              <th className={th}>Stage</th>
              <th className={th}>Delivery date</th>
              <th className={`${th} text-right`}>Days overdue</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.key} className={`border-t border-slate-100 ${r.daysOverdue ? 'bg-rose-50/60' : ''}`}>
                <td className={`${td} font-medium`}>
                  {r.orderId ? (
                    <a href={`/orders/${r.orderId}`} className="text-blue-700 hover:underline">
                      {r.po}
                    </a>
                  ) : (
                    r.po
                  )}
                  {/* Puja 10-12-2026: BOM status + link to the latest BOM. */}
                  {r.orderId ? <div className="mt-0.5"><BomChip orderId={r.orderId} /></div> : null}
                </td>
                <td className={td}>
                  <div>{r.client ?? '–'}</div>
                  {r.project && <div className="text-[11px] text-slate-500">{r.project}</div>}
                </td>
                <td className={td}>
                  {r.source}
                  {r.duplicateLines > 0 && <div className="text-[11px] text-amber-700" title="Repeated legacy planning lines not counted">{r.duplicateLines} repeat line(s) dropped</div>}
                </td>
                <td className={`${td} whitespace-nowrap`}>{fmtDate(r.poDate)}</td>
                <td className={`${td} text-right tabular-nums`}>{mt(r.plannedMt)}</td>
                <td className={`${td} text-right tabular-nums`}>
                  {mt(r.dispatchedMt)}
                  <div className="text-[10px] text-slate-500">{r.executedSource}</div>
                </td>
                <td className={`${td} text-right tabular-nums ${r.outMt - r.dispatchedMt > 0.5 ? 'text-amber-700' : ''}`} title={r.outMt - r.dispatchedMt > 0.5 ? 'More went out than is billed – see Unbilled dispatch' : undefined}>
                  {mt(r.outMt)}
                </td>
                <td className={`${td} text-right font-semibold tabular-nums`}>{mt(r.balanceMt)}</td>
                <td className={td}>{r.stage}</td>
                <td className={`${td} whitespace-nowrap`}>{fmtDate(r.deliveryDate)}</td>
                <td className={`${td} text-right font-semibold tabular-nums text-rose-700`}>{r.daysOverdue || ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {shown.length === 0 && <p className="px-4 py-3 text-xs text-slate-400">No pending orders.</p>}
      </div>
    </div>
  );
}
