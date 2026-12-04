'use client';

import { useMemo, useState, type ReactNode } from 'react';

/**
 * Material picker for job-work entries (user 04-12-2026): the material live for sending OUT / receiving IN as a
 * searchable multi-select list with pieces per row (default = all available). When nothing is live the table still
 * shows its columns with one blank row.
 */
export interface PickRow { key: string; label: ReactNode; search: string; available: number; detail?: ReactNode }

export function MaterialPicker({ rows, value, onChange, availableLabel = 'Available' }: { rows: PickRow[]; value: Record<string, string>; onChange: (v: Record<string, string>) => void; availableLabel?: string }) {
  const [q, setQ] = useState('');
  const shown = useMemo(() => {
    const s = q.trim().toUpperCase();
    return s ? rows.filter((r) => r.search.toUpperCase().includes(s)) : rows;
  }, [rows, q]);
  const picked = Object.keys(value).filter((k) => value[k] !== undefined);
  const allOn = shown.length > 0 && shown.every((r) => value[r.key] !== undefined);
  const toggle = (r: PickRow, on: boolean) => {
    const v = { ...value };
    if (on) v[r.key] = String(r.available);
    else delete v[r.key];
    onChange(v);
  };
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <input className="h-9 w-64 rounded border border-slate-300 px-2 text-sm" placeholder="Search order, mark, section, card…" value={q} onChange={(e) => setQ(e.target.value)} />
        <span className="text-xs text-slate-600">{shown.length} of {rows.length} live · <b>{picked.length}</b> selected · {picked.reduce((t, k) => t + (Number(value[k]) || 0), 0)} pcs</span>
        {picked.length > 0 && <button type="button" className="text-xs text-blue-700 underline" onClick={() => onChange({})}>Clear selection</button>}
      </div>
      <div className="max-h-80 overflow-auto rounded border">
        <table className="w-full text-sm">
          <thead className="sticky top-0 bg-slate-50 text-left text-xs text-slate-600">
            <tr>
              <th className="w-8 p-1"><input type="checkbox" aria-label="Select all shown" checked={allOn} disabled={!shown.length} onChange={(e) => { const v = { ...value }; for (const r of shown) { if (e.target.checked) v[r.key] = v[r.key] ?? String(r.available); else delete v[r.key]; } onChange(v); }} /></th>
              <th className="p-1">Material</th>
              <th className="p-1 text-right">{availableLabel}</th>
              <th className="w-24 p-1">Pcs now</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => {
              const on = value[r.key] !== undefined;
              const over = on && Number(value[r.key]) > r.available;
              return (
                <tr key={r.key} className={`border-t ${on ? 'bg-blue-50' : ''}`}>
                  <td className="p-1"><input type="checkbox" checked={on} onChange={(e) => toggle(r, e.target.checked)} /></td>
                  <td className="p-1">{r.label}{r.detail && <div className="text-xs text-slate-500">{r.detail}</div>}</td>
                  <td className="p-1 text-right font-semibold">{r.available}</td>
                  <td className="p-1">
                    <input className={`h-8 w-20 rounded border px-1 ${over ? 'border-rose-500 text-rose-700' : 'border-slate-300'}`} inputMode="numeric" disabled={!on} value={value[r.key] ?? ''} onChange={(e) => onChange({ ...value, [r.key]: e.target.value.replace(/\D/g, '') })} />
                  </td>
                </tr>
              );
            })}
            {!shown.length && (
              <tr className="border-t">
                <td className="p-1"><input type="checkbox" disabled /></td>
                <td className="p-1 text-slate-400">{rows.length ? 'No match for the search' : 'No live material right now'}</td>
                <td className="p-1" />
                <td className="p-1" />
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
