'use client';

import { useEffect, useState } from 'react';
import { orderStageTilesAction } from '@/app/actions/orderExec';

type Data = Extract<Awaited<ReturnType<typeof orderStageTilesAction>>, { success: true }>['data'];

const dmy = (s: string | null) => (s ? `${s.slice(8, 10)}-${s.slice(5, 7)}-${s.slice(2, 4)}` : '–');
const mt = (kg: number) => `${(kg / 1000).toFixed(1)} MT`;
const TONE = { red: 'border-rose-300 bg-rose-50 text-rose-800', amber: 'border-amber-300 bg-amber-50 text-amber-800', green: 'border-emerald-300 bg-emerald-50 text-emerald-800', grey: 'border-slate-200 bg-white text-slate-700' } as const;

/**
 * Stage tiles (Puja 05-12-2026): one tile per head with % complete, start, days taken, days left and the expected end
 * of the stage; the last tile maps the expected delivery date against the due date. Same forecast as Home.
 */
export function StageTiles({ orderId }: { orderId: number }) {
  const [d, setD] = useState<Data | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    void orderStageTilesAction(orderId).then((r) => (r.success ? setD(r.data) : setErr(r.error)));
  }, [orderId]);
  if (err) return <p className="text-xs text-rose-700">Stage tiles: {err}</p>;
  if (!d) return <p className="text-xs text-slate-500">Loading stage tiles…</p>;
  const dl = d.delivery;
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
      {d.tiles.map((t) => {
        const tone = t.state === 'DONE' ? 'green' : t.late ? 'red' : t.state === 'NA' ? 'grey' : t.stage === d.delayingStage ? 'amber' : 'grey';
        return (
          <div key={t.stage} className={`rounded-xl border px-3 py-2 shadow-sm ${TONE[tone]} ${t.state === 'NA' ? 'opacity-60' : ''}`} title={t.basis ?? undefined}>
            <div className="text-[10px] font-bold uppercase tracking-wide opacity-80">{t.label}</div>
            {t.state === 'NA' ? (
              <div className="mt-1 text-xs">{t.basis}</div>
            ) : (
              <>
                <div className="mt-0.5 flex items-baseline justify-between">
                  <span className="text-lg font-semibold tabular-nums">{t.pct === null ? '–' : `${t.pct}%`}</span>
                  <span className="text-[10px]">{t.state === 'DONE' ? 'Done' : t.state === 'IN_PROGRESS' ? 'In progress' : 'Not started'}</span>
                </div>
                <div className="my-1 h-1.5 w-full overflow-hidden rounded bg-black/10" role="progressbar" aria-valuenow={t.pct ?? 0} aria-valuemin={0} aria-valuemax={100} aria-label={`${t.label} complete`}>
                  <div className="h-full bg-current opacity-70" style={{ width: `${t.pct ?? 0}%` }} />
                </div>
                <div className="text-[11px] leading-snug">
                  {mt(t.doneKg)} of {mt(t.totalKg)}
                  <br />
                  {t.started ? `Started ${dmy(t.started)} · ${t.daysTaken} d taken` : 'Not started'}
                  <br />
                  {t.state === 'DONE' ? `Finished ${dmy(t.expectedEnd)}` : t.daysLeft !== null ? `${t.daysLeft} d left · ends ${dmy(t.expectedEnd)}` : 'End not forecast'}
                  {t.stage === d.delayingStage && t.state !== 'DONE' && <div className="font-semibold">Delaying stage</div>}
                </div>
              </>
            )}
          </div>
        );
      })}
      <div className={`rounded-xl border-2 px-3 py-2 shadow-sm ${TONE[dl.tone]}`}>
        <div className="text-[10px] font-bold uppercase tracking-wide opacity-80">Expected delivery</div>
        <div className="mt-0.5 text-lg font-semibold tabular-nums">{dl.expected ? dmy(dl.expected) : '–'}</div>
        <div className="text-[11px] leading-snug">
          Due {dmy(dl.due)}
          {dl.slipDays !== null && <> · {dl.slipDays > 0 ? <b>{dl.slipDays} d late</b> : dl.slipDays === 0 ? 'on the day' : `${-dl.slipDays} d early`}</>}
          <br />
          {dl.pct !== null ? `${dl.pct}% dispatched` : 'Weight not known'}
          {dl.daysSincePo !== null && (
            <>
              <br />
              {dl.daysSincePo} d since PO{dl.totalDays !== null ? ` · ${dl.totalDays} d PO → delivery` : ''}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
