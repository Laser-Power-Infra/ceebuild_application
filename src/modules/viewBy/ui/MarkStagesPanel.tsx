'use client';

import { useMemo, useState } from 'react';
import type { MarkStageRow } from '@/modules/viewBy/server/markStages';

/** Every open mark, stage by stage (Puja 20-12-2026). Filter by order or search a mark; over-made = red "+N". */
export function MarkStagesPanel({ rows }: { rows: MarkStageRow[] }) {
  const orders = useMemo(() => [...new Set(rows.map((r) => r.order))].sort(), [rows]);
  const [ord, setOrd] = useState('');
  const [q, setQ] = useState('');
  const list = rows.filter((r) => (!ord || r.order === ord) && (!q || r.mark.toUpperCase().includes(q.toUpperCase()))).slice(0, 300);
  const c = (v: number, qty: number) => (v > qty ? <span className="text-red-700">{v.toLocaleString('en-IN')} (+{v - qty})</span> : v ? v.toLocaleString('en-IN') : <span className="text-slate-400">–</span>);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2 text-sm">
        <select aria-label="Order" className="rounded border border-slate-300 px-2 py-1" value={ord} onChange={(e) => setOrd(e.target.value)}>
          <option value="">All orders ({orders.length})</option>
          {orders.map((o) => (
            <option key={o} value={o}>{o}</option>
          ))}
        </select>
        <input aria-label="Search mark" className="rounded border border-slate-300 px-2 py-1" placeholder="Search mark" value={q} onChange={(e) => setQ(e.target.value)} />
        <span className="self-center text-xs text-slate-500">{list.length} of {rows.length} marks</span>
      </div>
      <div className="overflow-x-auto rounded border border-slate-200">
        <table className="min-w-full text-xs">
          <thead className="bg-slate-50 text-left">
            <tr>{['Order', 'Mark', 'Section', 'Qty', 'Cut', 'Holing', 'Notching', 'Bending', 'Welding', 'Marking', 'Stage OK', 'Galv IN', 'Dispatched'].map((h, i) => <th key={h} className={`p-1.5 ${i > 2 ? 'text-right' : ''}`}>{h}</th>)}</tr>
          </thead>
          <tbody>
            {list.map((r) => (
              <tr key={`${r.orderId}-${r.mark}`} className="border-t">
                <td className="p-1.5">{r.order}</td>
                <td className="p-1.5 font-medium">{r.mark}</td>
                <td className="p-1.5">{r.section}</td>
                <td className="p-1.5 text-right tabular-nums">{r.qty.toLocaleString('en-IN')}</td>
                {[r.cut, r.holing, r.notching, r.bending, r.welding, r.marking, r.stageOk, r.galvIn, r.dispatched].map((v, i) => (
                  <td key={i} className="p-1.5 text-right tabular-nums">{c(v, r.qty)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
