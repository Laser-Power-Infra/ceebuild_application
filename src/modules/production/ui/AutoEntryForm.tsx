'use client';

import { isAdminRole } from '@/lib/auth/session';
import { useEffect, useMemo, useState } from 'react';
import { Modal, FormError, fieldCls, labelCls } from '@/components/Modal';
import { Button } from '@/components/ui/button';
import { autoEntryOptionsAction, previewAutoEntryAction, saveAutoEntryAction } from '@/app/actions/production';
import { SHIFTS } from '../columns';
import { EMPTY_LABOUR, LabourPicker, labourMissing } from './LabourPicker';
import type { AutoEntryOptions, AutoEntryPreview } from '../autoEntryTypes';

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const kg = (v: number | null) => (v === null ? '–' : v.toLocaleString('en-IN', { maximumFractionDigits: 1 }));

/**
 * Add production (Puja 28-11-2026): the shop floor gives machine, section, cut length and pieces;
 * PO, client, mark, BOM line, drawing and weight are mapped from the active plan. The split is shown
 * before saving and can be changed; excess is kept as stock, never allocated silently.
 */
export function AutoEntryForm({ orderId, role, onClose, onSaved }: { orderId?: number; role: string; onClose: () => void; onSaved: (message: string) => void }) {
  const [opts, setOpts] = useState<AutoEntryOptions | null>(null);
  const [v, setV] = useState({ machineId: '', sectionKey: '', lengthMm: '', pieces: '', operatorName: '', date: today(), shift: 'A', remarks: '', overrideReason: '' });
  const [preview, setPreview] = useState<AutoEntryPreview | null>(null);
  const [split, setSplit] = useState<Record<number, string>>({});
  const [confirmExcess, setConfirmExcess] = useState(false);
  const [error, setError] = useState('');
  const [labour, setLabour] = useState(EMPTY_LABOUR);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void autoEntryOptionsAction(orderId ?? null).then((r) => (r.success ? setOpts(r.data) : setError(r.error)));
  }, [orderId]);

  const machine = opts?.machines.find((m) => String(m.id) === v.machineId);
  const section = opts?.sections.find((s) => s.sectionKey === v.sectionKey);
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const val = e.target.value;
    setV((s) => ({ ...s, [k]: val, ...(k === 'sectionKey' ? { lengthMm: '' } : {}) }));
    if (k !== 'operatorName' && k !== 'remarks' && k !== 'overrideReason') setPreview(null);
  };

  const input = (withSplit: boolean) => ({
    ...v,
    orderId: orderId ?? null,
    ...(withSplit && preview ? { split: preview.split.map((s) => ({ jobLineId: s.jobLineId, pieces: Number(split[s.jobLineId] ?? 0) || 0 })) } : {}),
  });

  const showSplit = async (withSplit = false) => {
    setBusy(true);
    setError('');
    const r = await previewAutoEntryAction(input(withSplit));
    setBusy(false);
    if (!r.success) {
      setPreview(null);
      return setError(r.error);
    }
    setPreview(r.data);
    setSplit(Object.fromEntries(r.data.split.map((s) => [s.jobLineId, String(s.pieces)])));
    setConfirmExcess(false);
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!preview) return showSplit();
    const lm = labourMissing(labour);
    if (lm) return setError(lm);
    setBusy(true);
    setError('');
    const r = await saveAutoEntryAction({ ...input(true), ...labour, confirmExcess });
    setBusy(false);
    if (!r.success) return setError(r.error);
    onSaved(`Saved: ${r.data.marks.join(', ') || 'no mark'}${r.data.excess ? ` · ${r.data.excess} excess piece(s) kept as stock (#${r.data.excessStockId ?? '–'})` : ''}.`);
  };

  const typedTotal = useMemo(() => Object.values(split).reduce((a, x) => a + (Number(x) || 0), 0), [split]);
  const pieces = Number(v.pieces) || 0;
  const excessNow = preview ? Math.max(0, pieces - typedTotal) : 0;
  const splitChanged = preview ? preview.split.some((s) => String(s.pieces) !== (split[s.jobLineId] ?? '0')) : false;

  return (
    <Modal title="Add production" onClose={onClose}>
      <form onSubmit={save} className="flex max-w-[900px] flex-col gap-3">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <div className="col-span-2 sm:col-span-3">
            <label className={labelCls} htmlFor="ae-machine">Machine (mandatory)</label>
            <select id="ae-machine" required className={fieldCls} value={v.machineId} onChange={set('machineId')}>
              <option value="">Choose the machine…</option>
              {(opts?.machines ?? []).map((m) => (
                <option key={m.id} value={m.id}>{m.code} · {m.opLabel} · {m.name}</option>
              ))}
            </select>
            {machine && <p className="mt-0.5 text-[11px] text-slate-500">Operation: {machine.opLabel} (from the machine master)</p>}
          </div>
          <div>
            <label className={labelCls} htmlFor="ae-section">Section</label>
            <select id="ae-section" required className={fieldCls} value={v.sectionKey} onChange={set('sectionKey')}>
              <option value="">{opts ? (opts.sections.length ? 'Choose…' : 'No section in the active plan') : 'Loading…'}</option>
              {(opts?.sections ?? []).map((s) => (
                <option key={s.sectionKey} value={s.sectionKey}>{s.label}</option>
              ))}
            </select>
          </div>
          <div>
            <label className={labelCls} htmlFor="ae-length">Cut length (mm)</label>
            <input id="ae-length" required inputMode="numeric" list="ae-lengths" className={fieldCls} value={v.lengthMm} onChange={set('lengthMm')} placeholder={section ? 'Choose or type' : 'Section first'} disabled={!section} />
            <datalist id="ae-lengths">
              {(section?.lengths ?? []).map((l) => (
                <option key={l.lengthMm} value={l.lengthMm}>{`${l.lengthMm} mm – ${l.pendingCut} pcs to cut`}</option>
              ))}
            </datalist>
          </div>
          <div>
            <label className={labelCls} htmlFor="ae-pieces">Pieces</label>
            <input id="ae-pieces" required inputMode="numeric" className={fieldCls} value={v.pieces} onChange={set('pieces')} />
          </div>
          <div>
            <label className={labelCls} htmlFor="ae-operator">Operator</label>
            <input id="ae-operator" maxLength={100} className={fieldCls} value={v.operatorName} onChange={set('operatorName')} />
          </div>
          <div>
            <label className={labelCls} htmlFor="ae-date">Date</label>
            <input id="ae-date" type="date" required max={today()} className={fieldCls} value={v.date} onChange={set('date')} />
          </div>
          <div>
            <label className={labelCls} htmlFor="ae-shift">Shift</label>
            <select id="ae-shift" className={fieldCls} value={v.shift} onChange={set('shift')}>
              {SHIFTS.map((s) => (
                <option key={s} value={s}>Shift {s}</option>
              ))}
            </select>
          </div>
          <div className="col-span-2 sm:col-span-3">
            <label className={labelCls} htmlFor="ae-remarks">Remarks</label>
            <input id="ae-remarks" maxLength={1000} className={fieldCls} value={v.remarks} onChange={set('remarks')} />
          </div>
        </div>

        {preview && (
          <div className="rounded-lg border border-slate-200">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50 px-3 py-2 text-xs">
              <span>
                <b>Auto-mapped split</b> · {preview.machineCode} ({preview.operation}) · {preview.sectionLabel} @ {v.lengthMm} mm · {kg(preview.totalKg)} kg total
              </span>
              <span className="text-slate-500">Plan priority: job card sequence, then delivery date. Change the pieces if needed.</span>
            </div>
            <div className="max-h-72 overflow-auto">
              <table className="min-w-full text-xs">
                <thead className="sticky top-0 bg-white text-left text-slate-500">
                  <tr>
                    <th className="px-2 py-1">PO (project · state)</th>
                    <th className="px-2 py-1">Client</th>
                    <th className="px-2 py-1">Mark / BOM line</th>
                    <th className="px-2 py-1">Drawing</th>
                    <th className="px-2 py-1">Job / card</th>
                    <th className="px-2 py-1 text-right">Pending</th>
                    <th className="px-2 py-1 text-right">Pieces</th>
                    <th className="px-2 py-1 text-right">Wt kg</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.split.map((s) => {
                    const n = Number(split[s.jobLineId] ?? 0) || 0;
                    return (
                      <tr key={s.jobLineId} className={`border-t border-slate-100 ${s.holdReason ? 'bg-amber-50' : ''}`}>
                        <td className="px-2 py-1">
                          <a className="font-semibold text-blue-700 hover:underline" href={`/orders/${s.orderId}?tab=production`}>{s.poNumber}</a>
                          <div className="text-slate-500">{[s.projectRef, s.state].filter(Boolean).join(' · ') || <span className="text-amber-700">project ref. / state missing</span>}</div>
                        </td>
                        <td className="px-2 py-1">{s.client ?? '–'}</td>
                        <td className="px-2 py-1">
                          <b>{s.markNo}</b> {s.memberName ? <span className="text-slate-500">{s.memberName}</span> : null}
                          {s.holdReason && <div className="text-amber-800">HOLD: {s.holdReason}</div>}
                        </td>
                        <td className="px-2 py-1">{s.drawingNo ? `${s.drawingNo}${s.drawingRev ? ` rev ${s.drawingRev}` : ''}` : '–'}</td>
                        <td className="px-2 py-1">{s.jobNo}{s.cardNo ? ` · ${s.cardNo}` : ''}</td>
                        <td className="px-2 py-1 text-right tabular-nums">{s.pending}</td>
                        <td className="px-2 py-1 text-right">
                          <input
                            aria-label={`Pieces for ${s.poNumber} ${s.markNo}`}
                            inputMode="numeric"
                            disabled={!!s.holdReason}
                            className="w-16 rounded border border-slate-300 px-1 py-0.5 text-right tabular-nums"
                            value={split[s.jobLineId] ?? '0'}
                            onChange={(e) => setSplit((x) => ({ ...x, [s.jobLineId]: e.target.value }))}
                          />
                        </td>
                        <td className="px-2 py-1 text-right tabular-nums">{kg(preview.kgPerM === null ? null : (n * Number(v.lengthMm) * preview.kgPerM) / 1000)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {splitChanged && <p className="border-t border-slate-100 px-3 py-1 text-[11px] text-blue-700">Split changed by hand (logged against the plan-priority split).</p>}
            {excessNow > 0 && preview.split.some((s) => s.holdReason && s.pending > 0) && (
              <p className="border-t border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                {excessNow} piece(s) match marks on hold (see HOLD above): they cannot be booked until the hold is cleared.
              </p>
            )}
            {excessNow > 0 && !preview.split.some((s) => s.holdReason && s.pending > 0) && (
              <label className="flex items-start gap-2 border-t border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                <input type="checkbox" checked={confirmExcess} onChange={(e) => setConfirmExcess(e.target.checked)} />
                <span>
                  <b>Excess – not required: {excessNow} piece(s).</b> They are not allocated to any mark; keep them as stock / WIP against {preview.sectionLabel} @ {v.lengthMm} mm.
                </span>
              </label>
            )}
            {preview.cuttingHeld.length > 0 && (
              <div className="border-t border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800" role="alert">
                <p className="font-semibold">Cutting held: {preview.cuttingHeld.join('; ')}</p>
                {isAdminRole(role) && (
                  <>
                    <label className="mt-1 block font-semibold" htmlFor="ae-override">Admin override reason (logged)</label>
                    <input id="ae-override" maxLength={500} className={fieldCls} value={v.overrideReason} onChange={set('overrideReason')} />
                  </>
                )}
              </div>
            )}
          </div>
        )}
        <LabourPicker value={labour} onChange={setLabour} idPrefix="ae" />
        <FormError error={error} />
        {/FIRST PIECE INSPECTION/.test(error) && isAdminRole(role) && !preview?.cuttingHeld.length && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-2 text-xs text-amber-900">
            <label className="block font-semibold" htmlFor="ae-fp-override">Admin first-piece override reason (logged)</label>
            <input id="ae-fp-override" maxLength={500} className={fieldCls} value={v.overrideReason} onChange={set('overrideReason')} />
          </div>
        )}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="button" variant="outline" disabled={busy || !v.machineId || !v.sectionKey || !v.lengthMm || !v.pieces} onClick={() => void showSplit(!!preview && splitChanged)}>
            {preview ? 'Re-check split' : 'Show split'}
          </Button>
          <Button type="submit" disabled={busy || !preview || (excessNow > 0 && !confirmExcess)}>{busy ? 'Saving…' : 'Save entry'}</Button>
        </div>
      </form>
    </Modal>
  );
}
