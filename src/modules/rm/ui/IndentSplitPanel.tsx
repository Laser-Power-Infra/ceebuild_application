'use client';

import { useCallback, useEffect, useState } from 'react';
import { indentSplitOptionsAction, requestIndentLineFromStockAction } from '@/app/actions/indentSplit';
import type { SplitOptions } from '@/modules/rm/server/indentSplit';
import { ISSUE_FIRST } from '@/lib/planning/indentSplit';

const field = 'h-8 rounded border border-slate-300 px-2 text-xs';

/**
 * Part of an indent line from store stock (Puja 08-12-2026 brief PART F, backlog 3.10): for each open line, the free
 * store rows of the same section and the same bar length; ask for N bars – Puja approves (stock-assign request, never
 * auto-approved), then the line is split: N bars From stock, the rest stays to order.
 */
export function IndentSplitPanel({ indentId, canAsk, onSaved }: { indentId: number; canAsk: boolean; onSaved?: () => void }) {
  const [o, setO] = useState<SplitOptions | null>(null);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [pick, setPick] = useState<Record<number, { stockId: string; bars: string; reason: string }>>({});
  const [busy, setBusy] = useState<number | null>(null);
  const load = useCallback(async () => {
    const r = await indentSplitOptionsAction(indentId);
    if (!r.success) return setErr(r.error);
    setO(r.data);
  }, [indentId]);
  useEffect(() => {
    void load();
  }, [load]);
  if (!o) return err ? <p className="mt-2 text-xs text-rose-700">{err}</p> : null;
  const withStock = o.lines.filter((l) => l.candidates.length && !l.problem);
  const pendingReq = o.requests.filter((r) => r.status === 'PENDING' || r.status === 'APPLYING');
  // Puja 11-12-2026: a Draft indent is never offered against store stock – issue it first.
  const draftWithStock = o.status === 'DRAFT' && o.lines.some((l) => l.candidates.length);
  if (!withStock.length && !o.requests.length) return draftWithStock ? <p className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-2 text-xs text-slate-600">{ISSUE_FIRST}</p> : null;
  const ask = async (lineId: number) => {
    const p = pick[lineId];
    setBusy(lineId);
    setErr('');
    setMsg('');
    const r = await requestIndentLineFromStockAction({ lineId, stockId: p?.stockId, bars: p?.bars, reason: p?.reason });
    setBusy(null);
    if (!r.success) return setErr(r.error);
    setMsg(r.data.message);
    setPick((x) => ({ ...x, [lineId]: { stockId: '', bars: '', reason: '' } }));
    await load();
    onSaved?.();
  };
  return (
    <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-2 text-xs">
      <p className="font-semibold text-slate-700">Part of a line from store stock (same section and bar length)</p>
      <p className="text-slate-500">Only N bars of a line From stock: Puja approves; then the line is split – N bars From stock (the store bars are reserved to this order), the rest stays to order. A line already on a PO is not split here.</p>
      {draftWithStock && <p className="text-slate-600">{ISSUE_FIRST}</p>}
      {withStock.length > 0 && (
        <table className="mt-1 min-w-full">
          <thead className="text-left text-slate-500">
            <tr>{['Line', 'Section · bar', 'Bars', 'Store row', 'Bars from stock', 'Reason (optional)', ''].map((h) => <th key={h} className="px-2 py-1">{h}</th>)}</tr>
          </thead>
          <tbody>
            {withStock.map((l) => {
              const p = pick[l.id] ?? { stockId: '', bars: '', reason: '' };
              const row = l.candidates.find((c) => String(c.stockId) === p.stockId) ?? null;
              const max = row ? Math.min(row.qty, l.bars) : l.bars;
              const n = Number(p.bars);
              const missing = [!row && 'pick the store row', !(Number.isInteger(n) && n > 0 && n <= max) && `bars 1 to ${max}`].filter(Boolean) as string[];
              const blocked = pendingReq.some((r) => r.lineId === l.id);
              return (
                <tr key={l.id} className="border-t border-slate-200">
                  <td className="px-2 py-1">#{l.id}{l.forMark ? ` · ${l.forMark}` : ''}</td>
                  <td className="px-2 py-1">{l.section} · {l.barLengthMm} mm</td>
                  <td className="px-2 py-1">{l.bars}{l.bufferBars ? ` + ${l.bufferBars} buffer` : ''}</td>
                  <td className="px-2 py-1">
                    <select className={field} value={p.stockId} onChange={(e) => setPick((x) => ({ ...x, [l.id]: { ...p, stockId: e.target.value, bars: p.bars || String(Math.min(l.bars, l.candidates.find((c) => String(c.stockId) === e.target.value)?.qty ?? 0) || '') } }))}>
                      <option value="">Store row…</option>
                      {l.candidates.map((c) => (
                        <option key={c.stockId} value={c.stockId}>{`#${c.stockId} · ${c.qty} bar(s)${c.location ? ` · ${c.location}` : ''}`}</option>
                      ))}
                    </select>
                  </td>
                  <td className="px-2 py-1"><input className={`${field} w-20`} inputMode="numeric" value={p.bars} onChange={(e) => setPick((x) => ({ ...x, [l.id]: { ...p, bars: e.target.value } }))} placeholder={`1–${max}`} /></td>
                  <td className="px-2 py-1"><input className={`${field} w-48`} value={p.reason} onChange={(e) => setPick((x) => ({ ...x, [l.id]: { ...p, reason: e.target.value } }))} /></td>
                  <td className="px-2 py-1">
                    {!canAsk ? (
                      <span className="text-slate-500">Factory / purchase asks (your login cannot).</span>
                    ) : blocked ? (
                      <span className="text-amber-800">A request for this line is waiting for Puja.</span>
                    ) : (
                      <span className="flex items-center gap-2">
                        <button type="button" className="h-8 rounded bg-blue-600 px-2 font-semibold text-white disabled:opacity-50" disabled={busy === l.id || missing.length > 0} onClick={() => void ask(l.id)}>
                          {busy === l.id ? 'Sending…' : 'Ask Puja'}
                        </button>
                        {missing.length > 0 && <span className="text-amber-800">To ask: {missing.join(', ')}.</span>}
                      </span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {o.requests.length > 0 && (
        <ul className="mt-2 list-disc pl-5">
          {o.requests.slice(0, 10).map((r) => (
            <li key={r.id}>
              <b>#{r.id}</b> {r.summary} – <span className={r.status === 'APPROVED' ? 'text-emerald-700' : r.status === 'REJECTED' ? 'text-rose-700' : 'text-amber-800'}>{r.status.toLowerCase()}</span>
              {r.requestedByName ? ` · ${r.requestedByName}` : ''}
              {r.result ? <span className="text-slate-500"> · {r.result}</span> : null}
            </li>
          ))}
        </ul>
      )}
      {err && <p className="mt-1 text-rose-700">{err}</p>}
      {msg && <p className="mt-1 font-semibold text-emerald-700">{msg}</p>}
    </div>
  );
}
