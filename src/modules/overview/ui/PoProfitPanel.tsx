'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Loader2, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Kpi, fmtNum } from '@/components/ServerTable';
import { poProfitListAction } from '@/app/actions/poProgress';
import { drillHref } from '@/lib/ui/drill';
import type { PoProfitRow } from '@/lib/costing/poProgress';

type SortKey = 'net' | 'netPct' | 'variancePct' | 'poValue' | 'costPct';

/** Control Tower roll-up of projected net profit per open PO (Admin only). */
export function PoProfitPanel({ reloadToken }: { reloadToken?: number }) {
  const [rows, setRows] = useState<PoProfitRow[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [onlyBad, setOnlyBad] = useState(false);
  const [sort, setSort] = useState<SortKey>('netPct');

  const load = useCallback(async () => {
    setBusy(true);
    const r = await poProfitListAction();
    setBusy(false);
    if (!r.success) return setError(r.error);
    setError('');
    setRows(r.data);
  }, []);
  useEffect(() => {
    void load();
  }, [load, reloadToken]);

  const bad = useMemo(() => (rows ?? []).filter((r) => !r.incomplete && (r.loss || r.belowMinVa)), [rows]);
  const shown = useMemo(() => {
    const xs = onlyBad ? bad : (rows ?? []);
    return [...xs].sort((a, b) => (a[sort] ?? -Infinity) - (b[sort] ?? -Infinity));
  }, [rows, bad, onlyBad, sort]);
  const tot = (f: (r: PoProfitRow) => number) => (rows ?? []).reduce((a, r) => a + f(r), 0);
  const netAll = tot((r) => r.net);
  const baseAll = tot((r) => r.projectedCost + r.projectedInterest);

  const th = (label: string, key?: SortKey) => (
    <th className="whitespace-nowrap px-2 py-1 text-right font-bold">
      {key ? (
        <button type="button" className={`hover:underline ${sort === key ? 'text-blue-700' : ''}`} onClick={() => setSort(key)}>
          {label}
        </button>
      ) : (
        label
      )}
    </th>
  );
  const td = 'px-2 py-1 text-right tabular-nums whitespace-nowrap';

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-4">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">Projected net profit per PO (Admin)</h2>
          <p className="text-xs text-slate-500">Open POs (cancelled / superseded / closed left out). Cost to date + estimate to complete + interest, live from the entries and the Costing Master.</p>
        </div>
        <div className="flex items-center gap-2">
          <label className="flex items-center gap-1.5 text-xs text-slate-600">
            <input type="checkbox" checked={onlyBad} onChange={(e) => setOnlyBad(e.target.checked)} />
            Loss / below margin only
          </label>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void load()}>
            {busy ? <Loader2 className="animate-spin" /> : <RefreshCw />} Recompute
          </Button>
        </div>
      </div>
      {error && <p className="text-xs font-bold text-rose-700">{error}</p>}
      {!rows ? (
        !error && <p className="text-sm text-slate-500">Loading…</p>
      ) : (
        <>
          <div className="mb-3 flex flex-wrap gap-3">
            {/* Tile rule (Puja 06-12-2026): each tile opens exactly its POs (/drill/po-profit, same listPoProfit rows). */}
            <Kpi label="Open POs" value={fmtNum(rows.length, 0)} href={drillHref('po-profit', '/overview', { v: 'count' })} />
            <Kpi label="PO value (Rs)" value={fmtNum(tot((r) => r.poValue), 0)} href={drillHref('po-profit', '/overview', { v: 'poValue' })} />
            <Kpi label="Cost to date (Rs)" value={fmtNum(tot((r) => r.costToDate), 0)} href={drillHref('po-profit', '/overview', { v: 'costToDate' })} />
            <Kpi label="Projected net (Rs)" value={`${fmtNum(netAll, 0)}${baseAll > 0 ? ` · ${fmtNum((netAll / baseAll) * 100, 1)}%` : ''}`} tone={netAll < 0 ? 'red' : 'green'} href={drillHref('po-profit', '/overview', { v: 'net' })} />
            <Kpi label="Loss / below margin" value={fmtNum(bad.length, 0)} tone={bad.length ? 'red' : undefined} href={drillHref('po-profit', '/overview', { v: 'bad' })} />
          </div>
          <div className="max-h-[32rem] overflow-auto rounded-lg border border-slate-200">
            <table className="min-w-full text-[11px]">
              <thead className="sticky top-0 bg-slate-50 text-slate-500">
                <tr>
                  <th className="px-2 py-1 text-left font-bold">PO</th>
                  {th('PO value', 'poValue')}
                  {th('Cost to date')}
                  {th('Est. to complete')}
                  {th('Interest to date')}
                  {th('Proj. interest')}
                  {th('Proj. net', 'net')}
                  {th('Net %', 'netPct')}
                  {th('Net /kg')}
                  {th('Quoted VA')}
                  {th('Variance', 'variancePct')}
                  {th('Cost %', 'costPct')}
                  {th('Prod / Galv / Disp %')}
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={r.orderId} className={`border-t border-slate-100 ${r.loss || r.belowMinVa ? 'bg-rose-50/50' : ''}`}>
                    <td className="px-2 py-1">
                      <a href={`/orders/${r.orderId}`} className="font-semibold text-blue-700 hover:underline">
                        {r.poNumber}
                      </a>
                      <div className="max-w-[14rem] truncate text-[10px] text-slate-500">{r.client ?? ''}</div>
                    </td>
                    <td className={td}>{fmtNum(r.poValue, 0)}</td>
                    <td className={td}>{fmtNum(r.costToDate, 0)}</td>
                    <td className={td}>{fmtNum(r.etc, 0)}</td>
                    <td className={td}>{fmtNum(r.interestToDate, 0)}</td>
                    <td className={td}>{fmtNum(r.projectedInterest, 0)}</td>
                    <td className={`${td} ${r.loss ? 'font-bold text-rose-700' : r.belowMinVa ? 'font-semibold text-rose-600' : 'text-emerald-700'}`}>{fmtNum(r.net, 0)}</td>
                    <td className={`${td} ${r.belowMinVa ? 'font-semibold text-rose-700' : ''}`}>{r.incomplete ? <span className="text-amber-700" title="No BOM / costing / RM booked yet: cost estimate incomplete">no cost basis</span> : r.netPct === null ? '–' : `${fmtNum(r.netPct, 1)}%`}</td>
                    <td className={td}>{fmtNum(r.netPerKg, 2)}</td>
                    <td className={td}>{r.quotedVaPct === null ? '–' : `${fmtNum(r.quotedVaPct, 1)}%`}</td>
                    <td className={`${td} ${r.variancePct !== null && r.variancePct < 0 ? 'text-rose-700' : ''}`}>{r.variancePct === null ? '–' : `${r.variancePct > 0 ? '+' : ''}${fmtNum(r.variancePct, 1)} pp`}</td>
                    <td className={td}>{fmtNum(r.costPct, 0)}%</td>
                    <td className={td}>
                      {fmtNum(r.producedPct, 0)} / {fmtNum(r.galvanisedPct, 0)} / {fmtNum(r.dispatchedPct, 0)}
                    </td>
                  </tr>
                ))}
                {shown.length === 0 && (
                  <tr>
                    <td colSpan={13} className="px-2 py-3 text-center text-slate-500">
                      {onlyBad ? 'No open PO is in loss or below the minimum margin.' : 'No open POs.'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
