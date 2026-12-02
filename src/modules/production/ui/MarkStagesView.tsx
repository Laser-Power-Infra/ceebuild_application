'use client';

import { useEffect, useState } from 'react';
import { orderMarkStagesAction } from '@/app/actions/dailyPlan';
import type { MarkStageRow } from '../dailyPlanTypes';

// Stage-wise done / balance per mark (nos, kg) from the production cards of the Daily Plan (M14 gaps):
// cutting -> punching / drilling -> notching -> bending -> welding -> threading (outside) -> marking.

const kg = (v: number | null) => (v === null ? '–' : v.toLocaleString('en-IN', { maximumFractionDigits: 1 }));

export function MarkStagesView({ orderId, reloadToken = 0 }: { orderId: number; reloadToken?: number }) {
  const [rows, setRows] = useState<MarkStageRow[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    void orderMarkStagesAction(orderId).then((r) => {
      if (!live) return;
      if (r.success) setRows(r.data);
      else setError(r.error);
    });
    return () => {
      live = false;
    };
  }, [orderId, reloadToken]);
  if (error) return <div className="text-sm text-red-700">{error}</div>;
  if (!rows) return null;
  if (!rows.length) return <div className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-500">No released production card for this order yet (Daily Plan).</div>;
  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
      <div className="px-4 pt-3 text-sm font-semibold">Stage-wise per mark (production cards) – done / balance, nos and kg</div>
      <table className="min-w-full text-xs">
        <thead className="bg-slate-50 text-left text-slate-500">
          <tr>
            <th className="px-3 py-2">Mark</th>
            <th className="px-3 py-2">Section</th>
            <th className="px-3 py-2 text-right">BOM nos</th>
            <th className="px-3 py-2">Stages (done / balance)</th>
            <th className="px-3 py-2">Cards</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.markNo} className="border-t border-slate-100 align-top">
              <td className="px-3 py-2 font-semibold">
                {r.markNo}
                {r.routeSource === 'EDITED' && <div className="font-normal text-blue-700">route edited</div>}
              </td>
              <td className="px-3 py-2 text-slate-600">{r.section ?? '–'}</td>
              <td className="px-3 py-2 text-right tabular-nums">{r.required}</td>
              <td className="px-3 py-2">
                <div className="flex flex-wrap gap-1">
                  {r.stages.map((s) => (
                    <span key={s.op} className={`rounded px-2 py-1 ${s.balanceNos === 0 ? 'bg-emerald-50 text-emerald-800' : s.doneNos > 0 ? 'bg-amber-50 text-amber-900' : 'bg-slate-50 text-slate-600'}`}>
                      <b>{s.label}</b> {s.doneNos} nos / {kg(s.doneKg)} kg · bal {s.balanceNos} / {kg(s.balanceKg)} kg
                    </span>
                  ))}
                </div>
              </td>
              <td className="px-3 py-2 text-slate-500">{r.cards.join(', ')}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
