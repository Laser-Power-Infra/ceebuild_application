'use client';

import { useCallback, useEffect, useState } from 'react';
import { FormError, fieldCls } from '@/components/Modal';
import { Button } from '@/components/ui/button';
import { dismissVendorPairAction, mergeVendorsAction, undoVendorMergeAction, vendorMergeOverviewAction, vendorMergePreviewAction } from '@/app/actions/vendors';
import { Badge, Card } from '@/modules/rm/ui/parts';
import type { vendorMergeOverview, vendorMergePreview } from '../server/merge';

type Overview = Awaited<ReturnType<typeof vendorMergeOverview>>;
type Preview = Awaited<ReturnType<typeof vendorMergePreview>>;

const dmy = (iso: string) => iso.slice(0, 10).split('-').reverse().join('-');

/**
 * Admin: vendors that look like one firm (fix 20, Puja 06-12-2026) – suggestions only. Preview shows every
 * record that moves; Merge needs a reason and the tick; Undo per merge; "Not the same firm" hides the pair.
 */
export function VendorMergeCard({ onChanged }: { onChanged?: () => void }) {
  const [ov, setOv] = useState<Overview | null>(null);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');
  const [pv, setPv] = useState<Preview | null>(null);
  const [reason, setReason] = useState('');
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => void vendorMergeOverviewAction().then((r) => (r.success ? setOv(r.data) : setError(r.error))), []);
  useEffect(load, [load]);

  const preview = async (keepId: number, mergedId: number) => {
    setError('');
    setMsg('');
    setChecked(false);
    setReason('');
    const r = await vendorMergePreviewAction(keepId, mergedId);
    if (r.success) setPv(r.data);
    else setError(r.error);
  };
  const act = async (p: Promise<{ success: boolean; error?: string; data?: unknown }>, ok: string) => {
    setBusy(true);
    setError('');
    const r = await p;
    setBusy(false);
    if (!r.success) return setError(r.error ?? 'Failed');
    setMsg(ok);
    setPv(null);
    load();
    onChanged?.();
  };

  return (
    <Card title={`Possible duplicate vendors – merge (Admin)${ov ? ` · ${ov.candidates.length} to check` : ''}`}>
      <p className="mb-2 text-xs text-slate-600">
        Suggestions only (same GSTIN, or the same name allowing one letter, e.g. ARIHANT / ARIHANTH). Nothing is merged without your click. The merge moves every record of the second vendor to the one kept,
        keeps the second as an old spelling and leaves it inactive (never deleted); Undo puts the records back.
      </p>
      {ov && !ov.ready && <p className="mb-2 rounded bg-amber-50 px-2 py-1 text-xs text-amber-900">The merge table is not created yet (migration 20261211140000_vendor_merges – set up by the app on its next start). Candidates are shown; merge is not possible until then.</p>}
      <FormError error={error} />
      {msg && <p className="mb-2 text-xs font-semibold text-emerald-700">{msg}</p>}
      {!ov ? (
        <p className="text-sm text-slate-500">Loading…</p>
      ) : ov.candidates.length === 0 ? (
        <p className="text-sm text-slate-500">No vendors look like duplicates.</p>
      ) : (
        <table className="min-w-full text-xs">
          <thead>
            <tr className="text-left text-slate-500">
              {['Vendor A', 'Vendor B', 'Why', ''].map((h) => (
                <th key={h} className="px-2 py-1 font-semibold">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {ov.candidates.map((c) => {
              const keep = c.keepId === c.a.id ? c.a : c.b;
              const other = c.keepId === c.a.id ? c.b : c.a;
              return (
                <tr key={`${c.a.id}-${c.b.id}`} className="border-t border-slate-100 align-top">
                  {[c.a, c.b].map((v) => (
                    <td key={v.id} className="px-2 py-1">
                      <div className="font-semibold">{v.code} · {v.name}</div>
                      <div className="text-[11px] text-slate-500">{v.gstNo ?? 'no GSTIN'} · {v.mobile ?? 'no mobile'}{v.id === c.keepId ? ' · suggested to keep' : ''}</div>
                    </td>
                  ))}
                  <td className="px-2 py-1">{c.why}</td>
                  <td className="whitespace-nowrap px-2 py-1">
                    <div className="flex flex-col gap-1">
                      <button type="button" className="text-left text-blue-700 underline" onClick={() => void preview(keep.id, other.id)}>Preview: keep {keep.code}</button>
                      <button type="button" className="text-left text-blue-700 underline" onClick={() => void preview(other.id, keep.id)}>Preview: keep {other.code}</button>
                      <button
                        type="button"
                        className="text-left text-slate-500 underline"
                        disabled={busy || !ov.ready}
                        onClick={() => {
                          const why = prompt(`${c.a.name} and ${c.b.name} are different firms? They will not be suggested again.\nReason:`, 'not the same firm');
                          if (why !== null) void act(dismissVendorPairAction(c.a.id, c.b.id, why), 'Pair hidden.');
                        }}
                      >
                        Not the same firm
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}

      {pv && (
        <div className="mt-3 rounded-lg border border-blue-200 bg-blue-50 p-3 text-xs">
          <p className="font-semibold">
            Merge {pv.merged.code} {pv.merged.name} → keep {pv.keep.code} {pv.keep.name}
          </p>
          <p className="mt-1">Records that move ({pv.totalRows}):</p>
          {pv.refs.length ? (
            <ul className="ml-4 list-disc">
              {pv.refs.map((r) => (
                <li key={`${r.table}.${r.column}`}>{r.table} · {r.column}: {r.rows}</li>
              ))}
            </ul>
          ) : (
            <p className="ml-4 text-slate-600">none</p>
          )}
          {pv.fills.length > 0 && <p className="mt-1">Blank fields of the kept vendor filled: {pv.fills.map((f) => `${f.field} = ${f.value}`).join(', ')}</p>}
          {pv.addTypes.length > 0 && <p className="mt-1">Vendor types added: {pv.addTypes.join(', ')}</p>}
          {pv.notUndoable.length > 0 && <p className="mt-1 text-rose-700">Cannot merge: {pv.notUndoable.join(', ')} has no single key.</p>}
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <input aria-label="Reason for the merge" placeholder="Reason (e.g. same firm – old spelling)" className={`${fieldCls} max-w-sm`} value={reason} onChange={(e) => setReason(e.target.value)} />
            <label className="flex items-center gap-1">
              <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} /> I checked the list above
            </label>
            <Button disabled={busy || !checked || !reason.trim() || !pv.ready || pv.notUndoable.length > 0} onClick={() => void act(mergeVendorsAction(pv.keep.id, pv.merged.id, reason), `${pv.merged.name} merged into ${pv.keep.name}.`)}>
              Merge
            </Button>
            <Button variant="outline" onClick={() => setPv(null)}>Cancel</Button>
          </div>
        </div>
      )}

      {ov && ov.merges.length > 0 && (
        <div className="mt-4">
          <h4 className="mb-1 text-xs font-semibold text-slate-700">Merges done</h4>
          <table className="min-w-full text-xs">
            <tbody>
              {ov.merges.map((m) => (
                <tr key={m.id} className="border-t border-slate-100">
                  <td className="px-2 py-1">#{m.id}</td>
                  <td className="px-2 py-1">{m.mergedName} → {m.keepName}</td>
                  <td className="px-2 py-1">{m.rowsMoved} record(s)</td>
                  <td className="px-2 py-1">{m.by} · {dmy(m.at)}{m.reason ? ` · ${m.reason}` : ''}</td>
                  <td className="px-2 py-1">
                    {m.undoneAt ? (
                      <Badge>Undone {dmy(m.undoneAt)}{m.undoneBy ? ` by ${m.undoneBy}` : ''}</Badge>
                    ) : (
                      <button type="button" className="text-rose-700 underline" disabled={busy} onClick={() => confirm(`Undo merge #${m.id}? ${m.mergedName} gets its records back.`) && void act(undoVendorMergeAction(m.id), `Merge #${m.id} undone.`)}>
                        Undo
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
