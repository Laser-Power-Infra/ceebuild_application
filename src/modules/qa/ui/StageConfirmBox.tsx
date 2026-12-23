'use client';
import { useEffect, useState } from 'react';
import { confirmStageChecksAction, pendingStageChecksAction } from '@/app/actions/qa';
import type { PendingStageCheck } from '@/modules/qa/server/stageConfirm';

/** Puja 23-12-2026: production entries without a stage inspection record – the checker confirms them in one go. */
export function StageConfirmBox({ canEdit }: { canEdit: boolean }) {
  const [rows, setRows] = useState<PendingStageCheck[] | null>(null);
  const [pick, setPick] = useState<Set<string>>(new Set());
  const [ok, setOk] = useState(false);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const load = () => void pendingStageChecksAction().then((r) => (r.success ? (setRows(r.data), setPick(new Set(r.data.map((x) => x.key)))) : setMsg(r.error)));
  useEffect(load, []);
  if (!rows) return msg ? <p className="m-3 text-xs text-rose-700">Stage inspection list: {msg}</p> : null;
  const save = async () => {
    setBusy(true);
    const r = await confirmStageChecksAction({ keys: [...pick], confirmed: ok });
    setBusy(false);
    if (!r.success) return setMsg(r.error);
    setMsg(`${r.data.created} stage record(s) saved in your name.${r.data.failed.length ? ` Not saved: ${r.data.failed.join('; ')}` : ''}`);
    setOk(false);
    load();
  };
  return (
    <section className="m-3 rounded-lg border border-slate-200 bg-white p-3 text-sm">
      <h2 className="mb-1 font-bold">Stage inspection to record – production entries without an F-02 record ({rows.length})</h2>
      <p className="mb-2 text-xs text-slate-600">Untick any mark that had a deviation and enter its real readings on the order&apos;s QA tab. The ticked lines are saved as checked, actual = drawing, in your name.</p>
      {rows.length === 0 ? <p className="text-xs text-emerald-700">Nothing pending.</p> : (
        <div className="max-h-80 overflow-auto">
          <table className="w-full text-xs">
            <thead><tr className="text-left"><th className="p-1"><input type="checkbox" checked={pick.size === rows.length} onChange={(e) => setPick(e.target.checked ? new Set(rows.map((x) => x.key)) : new Set())} /></th><th className="p-1">Day</th><th className="p-1">Order</th><th className="p-1">Mark</th><th className="p-1">Stage</th><th className="p-1">Length mm</th><th className="p-1">Pcs</th><th className="p-1">Machine</th></tr></thead>
            <tbody>
              {rows.map((x) => (
                <tr key={x.key} className="border-t">
                  <td className="p-1"><input type="checkbox" checked={pick.has(x.key)} onChange={(e) => { const s = new Set(pick); if (e.target.checked) s.add(x.key); else s.delete(x.key); setPick(s); }} /></td>
                  <td className="p-1">{x.day}</td><td className="p-1">{x.poNumber}</td><td className="p-1">{x.markNo}</td>
                  <td className="p-1">{x.stage === 'CUTTING' ? 'Cutting' : 'Punch / drill / notch / bend'}</td><td className="p-1">{x.len ?? '–'}</td><td className="p-1">{x.pcs}</td><td className="p-1">{x.machine ?? ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {canEdit && rows.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <label className="text-xs"><input type="checkbox" checked={ok} onChange={(e) => setOk(e.target.checked)} /> I confirm these {pick.size} line(s) were measured at the shop and matched the drawing</label>
          <button type="button" className="rounded bg-blue-700 px-3 py-1 text-xs font-semibold text-white disabled:opacity-50" disabled={busy || !ok || !pick.size} onClick={() => void save()}>Save as checked</button>
        </div>
      )}
      {msg && <p className="mt-1 text-xs">{msg}</p>}
    </section>
  );
}
