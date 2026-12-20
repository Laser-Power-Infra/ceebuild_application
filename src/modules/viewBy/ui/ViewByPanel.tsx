'use client';

import { Fragment, useMemo, useState } from 'react';
import type { WorkRow } from '@/modules/viewBy/server/workInHand';

// "View by" (Puja 20-12-2026): the same work in hand grouped the way each person thinks – office by client / order,
// factory by mark / section. Read-only; totals are the same whatever the grouping.
const DIMS = [
  { key: 'client', label: 'Client' },
  { key: 'order', label: 'Order' },
  { key: 'mark', label: 'Mark' },
  { key: 'section', label: 'Section' },
] as const;
type Dim = (typeof DIMS)[number]['key'];
const kg = (n: number) => Math.round(n).toLocaleString('en-IN');

export function ViewByPanel({ rows, initial = 'client', title = 'Work in hand' }: { rows: WorkRow[]; initial?: Dim; title?: string }) {
  const [dim, setDim] = useState<Dim>(initial);
  const [open, setOpen] = useState<string | null>(null);
  const groups = useMemo(() => {
    const m = new Map<string, { key: string; n: number; bom: number; made: number; disp: number; rows: WorkRow[] }>();
    for (const r of rows) {
      const k = dim === 'mark' ? `${r.mark} · ${r.order}` : String(r[dim] ?? '–');
      const g = m.get(k) ?? { key: k, n: 0, bom: 0, made: 0, disp: 0, rows: [] };
      g.n++;
      g.bom += r.bomKg;
      g.made += r.madeKg;
      g.disp += r.dispatchedKg;
      g.rows.push(r);
      m.set(k, g);
    }
    return [...m.values()].sort((a, b) => b.bom - b.disp - (a.bom - a.disp)).slice(0, 60);
  }, [rows, dim]);
  const tot = rows.reduce((a, r) => ({ bom: a.bom + r.bomKg, made: a.made + r.madeKg, disp: a.disp + r.dispatchedKg }), { bom: 0, made: 0, disp: 0 });
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-slate-500">{title} · View by</span>
        {DIMS.map((d) => (
          <button key={d.key} type="button" onClick={() => { setDim(d.key); setOpen(null); }} className={`rounded-full border px-3 py-1 text-xs ${dim === d.key ? 'border-slate-800 bg-slate-800 text-white' : 'border-slate-300 bg-white'}`} aria-pressed={dim === d.key}>
            {d.label}
          </button>
        ))}
      </div>
      <div className="overflow-x-auto rounded border border-slate-200">
        <table className="min-w-full text-xs">
          <thead className="bg-slate-50 text-left">
            <tr><th className="p-1.5">{DIMS.find((d) => d.key === dim)!.label}</th><th className="p-1.5 text-right">Lines</th><th className="p-1.5 text-right">BOM kg</th><th className="p-1.5 text-right">Made kg</th><th className="p-1.5 text-right">Dispatched kg</th><th className="p-1.5 text-right">Balance kg</th></tr>
          </thead>
          <tbody>
            {groups.map((g) => (
              <Fragment key={g.key}>
                <tr className="cursor-pointer border-t hover:bg-slate-50" onClick={() => setOpen(open === g.key ? null : g.key)}>
                  <td className="p-1.5 font-medium">{open === g.key ? '▾' : '▸'} {g.key}</td>
                  <td className="p-1.5 text-right tabular-nums">{g.n}</td>
                  <td className="p-1.5 text-right tabular-nums">{kg(g.bom)}</td>
                  <td className="p-1.5 text-right tabular-nums">{kg(g.made)}</td>
                  <td className="p-1.5 text-right tabular-nums">{kg(g.disp)}</td>
                  <td className="p-1.5 text-right tabular-nums">{kg(g.bom - g.disp)}</td>
                </tr>
                {open === g.key &&
                  g.rows.slice(0, 30).map((r, i) => (
                    <tr key={`${g.key}-${i}`} className="border-t bg-slate-50/60 text-slate-600">
                      <td className="p-1.5 pl-6">{[r.order, r.mark, r.section, r.client].filter((x, j) => [dim !== 'order', dim !== 'mark', dim !== 'section', dim !== 'client'][j]).join(' · ')}</td>
                      <td className="p-1.5 text-right tabular-nums">{kg(r.bomPcs)} pcs</td>
                      <td className="p-1.5 text-right tabular-nums">{kg(r.bomKg)}</td>
                      <td className="p-1.5 text-right tabular-nums">{kg(r.madeKg)}</td>
                      <td className="p-1.5 text-right tabular-nums">{kg(r.dispatchedKg)}</td>
                      <td className="p-1.5 text-right tabular-nums">{kg(r.bomKg - r.dispatchedKg)}</td>
                    </tr>
                  ))}
              </Fragment>
            ))}
            <tr className="border-t font-semibold"><td className="p-1.5">Total</td><td className="p-1.5 text-right tabular-nums">{rows.length}</td><td className="p-1.5 text-right tabular-nums">{kg(tot.bom)}</td><td className="p-1.5 text-right tabular-nums">{kg(tot.made)}</td><td className="p-1.5 text-right tabular-nums">{kg(tot.disp)}</td><td className="p-1.5 text-right tabular-nums">{kg(tot.bom - tot.disp)}</td></tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}
