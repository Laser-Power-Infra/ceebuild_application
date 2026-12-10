'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { errOf, isFresh, okOr } from '@/lib/ui/initial';
import { Button } from '@/components/ui/button';
import { FormError, Modal, fieldCls, labelCls } from '@/components/Modal';
import { instrumentNeedsAction, markInstrumentNeedAction, saveInstrumentNeedSpecAction } from '@/app/actions/factory';
import type { InstrumentNeedView } from '../server/instrumentNeeds';
import type { LabInstrumentView } from '../server/lab';

type View = Extract<Awaited<ReturnType<typeof instrumentNeedsAction>>, { success: true }>['data'];
const dmy = (d: string | null) => (d ? d.split('-').reverse().join('-') : '–');
const AV: Record<string, string> = { TO_CHECK: 'To check', AVAILABLE: 'Available', NOT_AVAILABLE: 'Not available' };
type NewInst = { name: string; instrumentNo: string; make: string; makerSerial: string; rangeText: string; leastCount: string; calibrationDate: string; dueDate: string; agency: string };
const NEW: NewInst = { name: '', instrumentNo: '', make: '', makerSerial: '', rangeText: '', leastCount: '', calibrationDate: '', dueDate: '', agency: '' };

/**
 * Required instruments (Fix 22, Puja 06-12-2026): the instruments the QA check lines and post-galvanising tests need,
 * each with its required spec. Satya marks each available (instrument from the register, or a new one with make /
 * serial / range / calibration) or not; missing / not matching = TO ARRANGE; a spec mismatch goes to Puja.
 */
export function InstrumentNeedsCard({ canEdit, isAdmin, instruments, onChanged, initial }: { canEdit: boolean; isAdmin: boolean; instruments: LabInstrumentView[]; onChanged: () => void; initial?: Awaited<ReturnType<typeof instrumentNeedsAction>> }) {
  const [v, setV] = useState<View | null>(okOr(initial, null));
  const [error, setError] = useState(errOf(initial));
  const fromServer = useRef(isFresh(initial));
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [mark, setMark] = useState<{ need: InstrumentNeedView; availability: string; instrumentId: string; isNew: boolean; inst: NewInst; remarks: string } | null>(null);
  const [spec, setSpec] = useState<{ need: InstrumentNeedView; specs: Record<string, string>; text: string } | null>(null);

  const load = useCallback(async () => {
    const r = await instrumentNeedsAction();
    if (!r.success) return setError(r.error);
    setV(r.data);
  }, []);
  useEffect(() => {
    // The server sent the first list; reload only when the instrument register changes after that.
    if (fromServer.current) {
      fromServer.current = false;
      return;
    }
    void load();
  }, [load, instruments]);

  const run = async (fn: () => Promise<{ success: boolean; data?: unknown; error?: string }>) => {
    setBusy(true);
    setError('');
    const r = await fn();
    setBusy(false);
    if (!r.success) return setError(r.error ?? 'Failed');
    setMsg(typeof r.data === 'string' ? r.data : 'Saved.');
    setMark(null);
    setSpec(null);
    await load();
    onChanged();
  };

  if (!v) return <p className="text-xs text-slate-500">{error || 'Loading the required instruments…'}</p>;
  const sameType = (n: InstrumentNeedView) => instruments.filter((i) => i.approvalStatus !== 'REJECTED' && (i.instrumentType === n.instrumentType || !i.instrumentType));
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-3">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <h2 className="text-sm font-semibold text-slate-900">Required instruments</h2>
        <span className="text-xs text-slate-600">
          {v.summary.required} required · <b className="text-emerald-700">{v.summary.arranged} arranged</b> · <b className={v.summary.toArrange ? 'text-rose-700' : 'text-slate-600'}>{v.summary.toArrange} to arrange</b>
        </span>
        <span className="text-[11px] text-slate-500">From the QA check lines and the post-galvanising tests. Puja approves only a spec that does not match; new instruments / calibrations go to her as before.</span>
      </div>
      {v.migration && <p className="mb-2 rounded bg-amber-50 px-2 py-1 text-xs text-amber-900">{v.migration} Until then the list is shown but cannot be marked.</p>}
      {msg && <p role="status" className="mb-2 text-xs font-semibold text-emerald-700">{msg}</p>}
      <FormError error={!mark && !spec ? error : ''} />
      <div className="overflow-x-auto">
        <table className="min-w-full text-xs">
          <thead className="bg-slate-50 text-left text-slate-500">
            <tr>{['Instrument needed', 'For', 'Required spec', 'Available?', 'Instrument (make · serial · range · calibration)', 'Status', ''].map((h) => <th key={h} className="px-2 py-1.5 font-bold">{h}</th>)}</tr>
          </thead>
          <tbody>
            {v.rows.map((n) => (
              <tr key={n.code} className="border-t border-slate-100 align-top">
                <td className="px-2 py-1.5"><div className="font-semibold">{n.label}</div><div className="text-slate-500">{n.typeLabel}</div></td>
                <td className="max-w-[14rem] px-2 py-1.5 text-slate-600">{n.checks.join(' · ') || '–'}</td>
                <td className={`max-w-[16rem] px-2 py-1.5 ${n.specToSet ? 'text-amber-700' : ''}`}>{n.required}</td>
                <td className="px-2 py-1.5">{AV[n.availability]}</td>
                <td className="px-2 py-1.5">
                  {n.instrument ? (
                    <>
                      <div className="font-semibold">{n.instrument.instrumentNo} {n.instrument.name}</div>
                      <div className="text-slate-500">{[n.instrument.make, n.instrument.makerSerial, n.instrument.rangeText, n.instrument.leastCount && `LC ${n.instrument.leastCount}`].filter(Boolean).join(' · ') || '–'}</div>
                      <div className="text-slate-500">Calibrated {dmy(n.instrument.calibrationDate)} · due {dmy(n.instrument.dueDate)}</div>
                      {n.specStatus === 'MISMATCH' && <div className="text-rose-700">{n.specNotes.join('; ')}</div>}
                    </>
                  ) : (
                    '–'
                  )}
                </td>
                <td className="px-2 py-1.5">
                  {n.problems.length ? (
                    <><span className="rounded bg-rose-100 px-1.5 py-0.5 font-bold text-rose-700">TO ARRANGE</span><div className="mt-1 text-rose-800">{n.problems.join(' · ')}</div></>
                  ) : (
                    <span className="rounded bg-emerald-100 px-1.5 py-0.5 font-bold text-emerald-700">Arranged{n.specApproval === 'APPROVED' ? ' (spec accepted by Puja)' : ''}</span>
                  )}
                  {n.markedBy && <div className="mt-1 text-[10px] text-slate-400">Marked by {n.markedBy}</div>}
                </td>
                <td className="whitespace-nowrap px-2 py-1.5">
                  <div className="flex flex-wrap gap-1">
                    {canEdit && v.setUp && (
                      <Button size="sm" variant="outline" disabled={busy} onClick={() => { setError(''); setMark({ need: n, availability: n.availability === 'TO_CHECK' ? 'AVAILABLE' : n.availability, instrumentId: n.instrument ? String(n.instrument.id) : '', isNew: false, inst: { ...NEW, name: n.label }, remarks: n.remarks ?? '' }); }}>Mark</Button>
                    )}
                    {isAdmin && v.setUp && (
                      <Button size="sm" variant="outline" disabled={busy} onClick={() => { setError(''); setSpec({ need: n, specs: { ...n.requiredSpecs }, text: n.requiredText ?? '' }); }}>Spec</Button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {mark && (
        <Modal title={`Mark: ${mark.need.label}`} onClose={() => setMark(null)}>
          <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); void run(() => markInstrumentNeedAction({ code: mark.need.code, availability: mark.availability, instrumentId: mark.isNew ? null : Number(mark.instrumentId) || null, newInstrument: mark.isNew ? mark.inst : null, remarks: mark.remarks })); }}>
            <p className="text-xs text-slate-600">Required: <b>{mark.need.required}</b></p>
            <div className="flex gap-3 text-sm">
              {['AVAILABLE', 'NOT_AVAILABLE'].map((a) => (
                <label key={a} className="inline-flex items-center gap-1"><input type="radio" name="av" checked={mark.availability === a} onChange={() => setMark({ ...mark, availability: a })} /> {AV[a]}</label>
              ))}
            </div>
            {mark.availability === 'AVAILABLE' && (
              <>
                <label className={labelCls}>
                  Instrument
                  <select className={fieldCls} value={mark.isNew ? '__new' : mark.instrumentId} onChange={(e) => setMark({ ...mark, isNew: e.target.value === '__new', instrumentId: e.target.value === '__new' ? '' : e.target.value })}>
                    <option value="">Pick from the register…</option>
                    {sameType(mark.need).map((i) => <option key={i.id} value={i.id}>{i.instrumentNo} · {i.name}{i.make ? ` · ${i.make}` : ''}{i.approvalStatus === 'PENDING' ? ' (awaiting Puja)' : ''}</option>)}
                    <option value="__new">+ New instrument (goes to Puja)</option>
                  </select>
                </label>
                {mark.isNew && (
                  <div className="grid grid-cols-2 gap-2">
                    {([['name', 'Instrument name'], ['instrumentNo', 'ID / serial no.'], ['make', 'Make'], ['makerSerial', 'Maker serial'], ['rangeText', 'Range (e.g. 0-300 mm)'], ['leastCount', 'Least count (e.g. 0.02 mm)'], ['calibrationDate', 'Calibration date'], ['dueDate', 'Calibration due'], ['agency', 'Calibration agency']] as [keyof NewInst, string][]).map(([k, l]) => (
                      <label key={k} className={labelCls}>
                        {l}
                        <input className={fieldCls} type={k === 'calibrationDate' || k === 'dueDate' ? 'date' : 'text'} value={mark.inst[k]} required={k === 'name' || k === 'instrumentNo'} onChange={(e) => setMark({ ...mark, inst: { ...mark.inst, [k]: e.target.value } })} />
                      </label>
                    ))}
                  </div>
                )}
              </>
            )}
            <label className={labelCls}>
              Remarks
              <input className={fieldCls} value={mark.remarks} maxLength={500} onChange={(e) => setMark({ ...mark, remarks: e.target.value })} />
            </label>
            <FormError error={error} />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setMark(null)}>Close</Button>
              <Button type="submit" disabled={busy}>Save</Button>
            </div>
          </form>
        </Modal>
      )}

      {spec && (
        <Modal title={`Required spec: ${spec.need.label}`} onClose={() => setSpec(null)}>
          <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); void run(() => saveInstrumentNeedSpecAction({ code: spec.need.code, requiredSpecs: spec.specs, requiredText: spec.text })); }}>
            {spec.need.specFields.length === 0 && <p className="text-xs text-slate-500">This instrument type has no spec fields – write the requirement in the note.</p>}
            {spec.need.specFields.map((f) => (
              <label key={f.key} className={labelCls}>
                {f.label} {f.rule === 'MIN' ? '(at least)' : f.rule === 'MAX' ? '(at most)' : '(equal to)'}{f.unit ? `, ${f.unit}` : ''}
                <input className={fieldCls} value={spec.specs[f.key] ?? ''} onChange={(e) => setSpec({ ...spec, specs: { ...spec.specs, [f.key]: e.target.value } })} />
              </label>
            ))}
            <label className={labelCls}>
              Note
              <input className={fieldCls} value={spec.text} maxLength={300} onChange={(e) => setSpec({ ...spec, text: e.target.value })} />
            </label>
            <FormError error={error} />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setSpec(null)}>Close</Button>
              <Button type="submit" disabled={busy}>Save</Button>
            </div>
          </form>
        </Modal>
      )}
    </section>
  );
}
