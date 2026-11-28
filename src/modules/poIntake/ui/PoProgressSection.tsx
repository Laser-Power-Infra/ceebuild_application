'use client';

import { useCallback, useEffect, useState } from 'react';
import { Loader2, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { fmtNum } from '@/components/ServerTable';
import { poProgressAction } from '@/app/actions/poProgress';
import { COST_LABELS, type PoProgressResult, type Projection } from '@/lib/costing/poProgress';

const rs = (n: number | null | undefined) => fmtNum(n, 0);
const pct = (n: number | null | undefined) => (n === null || n === undefined ? '–' : `${fmtNum(n, 1)}%`);

/** Bar with a label: share done of the whole. */
export function ProgressBar({ label, pct: p, detail }: { label: string; pct: number; detail?: string }) {
  return (
    <div className="flex min-w-[10rem] flex-1 flex-col gap-1">
      <div className="flex justify-between text-[11px] text-slate-600">
        <span className="font-semibold">{label}</span>
        <span className="tabular-nums">{fmtNum(p, 1)}%{detail ? ` · ${detail}` : ''}</span>
      </div>
      <div className="h-1.5 rounded-full bg-slate-100">
        <div className="h-full rounded-full bg-blue-600" style={{ width: `${Math.max(0, Math.min(100, p))}%` }} />
      </div>
    </div>
  );
}

const flagCls = (p: Pick<Projection, 'loss' | 'belowMinVa'>) => (p.loss ? 'text-rose-700 font-bold' : p.belowMinVa ? 'text-rose-600 font-semibold' : 'text-emerald-700 font-semibold');

function Cells({ p, poValue }: { p: Projection; poValue: number }) {
  const td = 'px-2 py-1 text-right tabular-nums whitespace-nowrap';
  return (
    <>
      <td className={td}>{rs(poValue)}</td>
      <td className={td}>
        {rs(p.costToDate)}
        <div className="text-[10px] text-slate-500">{p.costToDatePerKg !== null ? `${fmtNum(p.costToDatePerKg, 2)}/kg` : ''}</div>
      </td>
      <td className={td}>{rs(p.etc)}</td>
      <td className={td}>{rs(p.projectedCost)}</td>
      <td className={td}>{rs(p.interestToDate)}</td>
      <td className={td}>{rs(p.projectedInterest)}</td>
      <td className={`${td} ${flagCls(p)}`}>
        {rs(p.net)}
        <div className="text-[10px]">
          {pct(p.netPct)} · {p.netPerKg !== null ? `${fmtNum(p.netPerKg, 2)}/kg` : '–'}
        </div>
      </td>
      <td className={td}>{pct(p.quotedVaPct)}</td>
      <td className={`${td} ${p.variancePct !== null && p.variancePct < 0 ? 'text-rose-700' : ''}`}>{p.variancePct === null ? '–' : `${p.variancePct > 0 ? '+' : ''}${fmtNum(p.variancePct, 1)} pp`}</td>
    </>
  );
}

/** PO details tab: live cost to date, estimate to complete, interest and net profit (Admin only). */
export function PoProgressSection({ orderId }: { orderId: number }) {
  const [data, setData] = useState<PoProgressResult | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setBusy(true);
    const r = await poProgressAction(orderId);
    setBusy(false);
    if (!r.success) return setError(r.error);
    setError('');
    setData(r.data);
  }, [orderId]);
  useEffect(() => {
    void load();
  }, [load]);

  const th = 'px-2 py-1 font-bold text-right whitespace-nowrap';
  return (
    <section aria-label="Cost progress and net profit" className="flex flex-col gap-2 rounded-xl border border-slate-200 bg-white p-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">Cost progress, interest and net profit (Admin)</h2>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void load()}>
          {busy ? <Loader2 className="animate-spin" /> : <RefreshCw />} Recompute
        </Button>
      </div>
      {error && <p className="text-xs font-bold text-rose-700">{error}</p>}
      {!data ? (
        !error && <p className="text-xs text-slate-500">Loading…</p>
      ) : (
        <>
          {(data.total.loss || data.total.belowMinVa) && (
            <p role="status" className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-800">
              {data.total.loss ? 'Projected LOSS on this PO' : `Projected net ${pct(data.total.netPct)} is below the minimum VA ${data.minVaPct}%`}
            </p>
          )}
          <div className="overflow-x-auto rounded-lg border border-slate-200">
            <table className="min-w-full text-[11px]">
              <thead className="bg-slate-50 text-slate-500">
                <tr>
                  <th className="px-2 py-1 text-left font-bold">Line</th>
                  <th className={th}>PO value</th>
                  <th className={th}>Cost to date</th>
                  <th className={th}>Est. to complete</th>
                  <th className={th}>Projected cost</th>
                  <th className={th}>Interest to date</th>
                  <th className={th}>Proj. interest</th>
                  <th className={th}>Proj. net profit</th>
                  <th className={th}>Quoted VA</th>
                  <th className={th}>Variance</th>
                </tr>
              </thead>
              <tbody>
                {data.lines.map((l) => (
                  <tr key={l.id} className="border-t border-slate-100 align-top">
                    <td className="max-w-[16rem] px-2 py-1">
                      <span className="font-semibold">{l.lineNo}.</span> {l.description}
                      <div className="text-[10px] text-slate-500">
                        {l.qty !== null ? `${fmtNum(l.qty, 3)} ${l.unit ?? ''}` : ''} {l.rate !== null ? `@ ${fmtNum(l.rate, 2)}` : ''} · {fmtNum(l.share * 100, 1)}% of cost
                      </div>
                    </td>
                    <Cells p={l} poValue={l.poValue} />
                  </tr>
                ))}
                <tr className="border-t-2 border-slate-300 bg-slate-50 align-top font-semibold">
                  <td className="px-2 py-1">
                    PO total
                    <div className="text-[10px] font-normal text-slate-500">
                      Revenue {rs(data.total.revenue)}
                      {data.total.billed ? ` (billed ${rs(data.total.billed)})` : ''} · {fmtNum(data.total.kg / 1000, 3)} MT
                    </div>
                  </td>
                  <Cells p={data.total} poValue={data.total.poValue} />
                </tr>
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap gap-4">
            <ProgressBar label="Cost incurred vs projected" pct={data.progress.costPct} />
            <ProgressBar label="Produced (cut)" pct={data.progress.producedPct} detail={`${fmtNum(data.progress.producedKg / 1000, 3)} MT`} />
            <ProgressBar label="Galvanised" pct={data.progress.galvanisedPct} detail={`${fmtNum(data.progress.galvanisedKg / 1000, 3)} MT`} />
            <ProgressBar label="Dispatched" pct={data.progress.dispatchedPct} detail={`${fmtNum(data.progress.dispatchedKg / 1000, 3)} MT`} />
          </div>
          <p className="text-[11px] text-slate-600">
            Interest {data.interestPct.value}% per 30 days{data.interestPct.effectiveFrom ? ` (Costing Master from ${data.interestPct.effectiveFrom})` : ' (default)'} · expected collection {data.collection.date} ({data.collection.basis}) · net % is on the cost base, like VA % · red below the minimum VA {data.minVaPct}% · as on {data.asOf}
          </p>

          <details className="text-[11px]">
            <summary className="cursor-pointer font-semibold text-slate-700">Cost by head</summary>
            <table className="mt-1 min-w-full">
              <thead className="text-slate-500">
                <tr>
                  <th className="px-2 py-1 text-left">Head</th>
                  <th className={th}>To date</th>
                  <th className={th}>Est. to complete</th>
                  <th className={th}>Interest to date</th>
                  <th className={th}>Proj. interest</th>
                </tr>
              </thead>
              <tbody>
                {data.byCategory.map((c) => (
                  <tr key={c.category} className="border-t border-slate-100">
                    <td className="px-2 py-1">{c.label}</td>
                    <td className="px-2 py-1 text-right tabular-nums">{rs(c.toDate)}</td>
                    <td className="px-2 py-1 text-right tabular-nums">{rs(c.etc)}</td>
                    <td className="px-2 py-1 text-right tabular-nums">{rs(c.interestToDate)}</td>
                    <td className="px-2 py-1 text-right tabular-nums">{rs(c.interestProjected)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>

          <details className="text-[11px]">
            <summary className="cursor-pointer font-semibold text-slate-700">Cost entries ({data.items.length}) – every figure and its source</summary>
            <div className="mt-1 max-h-96 overflow-auto rounded-lg border border-slate-200">
              <table className="min-w-full">
                <thead className="sticky top-0 bg-slate-50 text-slate-500">
                  <tr>
                    {['Head', 'Basis', 'Date', 'Source', 'kg', 'Rs', 'Rs/kg', 'Paid on', 'Int. to date', 'Proj. int.', 'Rates used', 'Note'].map((h) => (
                      <th key={h} className="whitespace-nowrap px-2 py-1 text-left font-bold">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((i, k) => (
                    <tr key={k} className={`border-t border-slate-100 align-top ${i.basis === 'ETC' ? 'text-slate-500' : ''}`}>
                      <td className="whitespace-nowrap px-2 py-1">{COST_LABELS[i.category]}</td>
                      <td className="px-2 py-1">{i.basis === 'ACTUAL' ? 'Actual' : i.basis === 'STANDARD' ? 'Std rate' : 'ETC'}</td>
                      <td className="whitespace-nowrap px-2 py-1">{i.date}</td>
                      <td className="px-2 py-1">{i.ref}</td>
                      <td className="px-2 py-1 text-right tabular-nums">{fmtNum(i.kg, 1)}</td>
                      <td className="px-2 py-1 text-right tabular-nums">{rs(i.amount)}</td>
                      <td className="px-2 py-1 text-right tabular-nums">{fmtNum(i.ratePerKg, 2)}</td>
                      <td className="whitespace-nowrap px-2 py-1">{i.payDate}</td>
                      <td className="px-2 py-1 text-right tabular-nums">{rs(i.interestToDate)}</td>
                      <td className="px-2 py-1 text-right tabular-nums">{rs(i.interestProjected)}</td>
                      <td className="px-2 py-1">{i.rates.map((r) => `${r.kind} ${r.subject} ${r.value} ${r.unit}${r.effectiveFrom ? ` from ${r.effectiveFrom}` : ''}`).join('; ') || '–'}</td>
                      <td className="px-2 py-1">{i.note ?? ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>

          <details className="text-[11px]">
            <summary className="cursor-pointer font-semibold text-slate-700">Rates used and notes</summary>
            <ul className="mt-1 list-disc pl-5 text-slate-700">
              {data.ratesUsed.map((r, k) => (
                <li key={k}>
                  {r.kind} · {r.subject}: {r.value} {r.unit}
                  {r.effectiveFrom ? ` (effective ${r.effectiveFrom})` : ''}
                </li>
              ))}
            </ul>
            {data.notes.length > 0 && (
              <ul className="mt-2 list-disc pl-5 text-amber-800">
                {data.notes.map((n, k) => (
                  <li key={k}>{n}</li>
                ))}
              </ul>
            )}
          </details>
        </>
      )}
    </section>
  );
}
