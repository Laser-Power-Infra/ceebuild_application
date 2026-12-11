'use client';

import { Fragment, useCallback, useEffect, useState } from 'react';
import { errOf, okOr, useLoadEffect } from '@/lib/ui/initial';
import { Button } from '@/components/ui/button';
import { FormError, Modal, fieldCls, labelCls } from '@/components/Modal';
import { can } from '@/lib/auth/permissions';
import { readingOk } from '@/lib/factory/sampling';
import { deleteDimensionCheckAction, dimensionChecksAction, dimensionFormOptionsAction, previewSampleAction, saveDimensionCheckAction } from '@/app/actions/factory';

type Row = Extract<Awaited<ReturnType<typeof dimensionChecksAction>>, { success: true }>['data'][number];
type Opts = Extract<Awaited<ReturnType<typeof dimensionFormOptionsAction>>, { success: true }>['data'];
type Preview = Extract<Awaited<ReturnType<typeof previewSampleAction>>, { success: true }>['data'];
type Param = { param: string; nominal: string; plusTol: string; minusTol: string };
type Sample = { dotMarked: boolean; actual: string[]; remarks: string };

const STAGES = ['CUTTING', 'PUNCHING', 'DRILLING', 'NOTCHING', 'BENDING', 'WELDING', 'MARKING', 'POST_GALV'];
const today = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
const n = (s: string) => (s.trim() === '' || !Number.isFinite(Number(s)) ? null : Number(s));

/** Random dimension checks (spec 7B): IS 2500 Pt 1 level II sample from pieces processed, QAP quantum overrides. */
export function DimensionChecksPage({ role, initial }: { role: string; initial?: { rows: Awaited<ReturnType<typeof dimensionChecksAction>>; opts: Awaited<ReturnType<typeof dimensionFormOptionsAction>> } }) {
  const canEdit = can(role, 'qa.edit');
  const [rows, setRows] = useState<Row[]>(okOr(initial?.rows, []));
  const [opts, setOpts] = useState<Opts | null>(okOr(initial?.opts, null));
  const [error, setError] = useState(errOf(initial?.rows));
  const [open, setOpen] = useState(false);
  const [head, setHead] = useState({ checkDate: today(), orderId: '', machineId: '', stage: 'CUTTING', markNo: '', partCode: '', section: '', pcsProcessed: '', qapSampleQty: '', qapPerPcs: '', instrumentNo: '', remarks: '' });
  const [preview, setPreview] = useState<Preview | null>(null);
  const [params, setParams] = useState<Param[]>([{ param: 'Length (mm)', nominal: '', plusTol: '2', minusTol: '0' }]);
  const [samples, setSamples] = useState<Sample[]>([]);
  const [busy, setBusy] = useState(false);
  const [expanded, setExpanded] = useState<number | null>(null);

  const load = useCallback(async () => {
    const [r, o] = await Promise.all([dimensionChecksAction(), dimensionFormOptionsAction()]);
    if (!r.success) return setError(r.error);
    setRows(r.data);
    if (o.success) setOpts(o.data);
  }, []);
  useLoadEffect(load, initial);

  useEffect(() => {
    if (!open || !n(head.pcsProcessed)) return setPreview(null);
    const t = setTimeout(async () => {
      const r = await previewSampleAction({ pcsProcessed: head.pcsProcessed, qapSampleQty: head.qapSampleQty, qapPerPcs: head.qapPerPcs });
      if (!r.success) return setError(r.error);
      setPreview(r.data);
      setSamples((prev) => Array.from({ length: r.data.sampleSize }, (_, i) => prev[i] ?? { dotMarked: false, actual: [], remarks: '' }));
    }, 300);
    return () => clearTimeout(t);
  }, [open, head.pcsProcessed, head.qapSampleQty, head.qapPerPcs]);

  const save = async () => {
    setBusy(true);
    const r = await saveDimensionCheckAction({
      ...head,
      samples: samples.map((s) => ({ dotMarked: s.dotMarked, remarks: s.remarks, readings: params.map((p, j) => ({ param: p.param, nominal: p.nominal, plusTol: p.plusTol, minusTol: p.minusTol, actual: s.actual[j] ?? '' })) })),
    });
    setBusy(false);
    if (!r.success) return setError(r.error);
    setOpen(false);
    setSamples([]);
    await load();
  };

  const setActual = (i: number, j: number, v: string) => setSamples((ss) => ss.map((s, k) => (k === i ? { ...s, actual: Object.assign([...s.actual], { [j]: v }) } : s)));

  return (
    <div className="space-y-4 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-bold text-slate-900">Random dimension checks</h1>
          <p className="text-xs text-slate-500">Sample size is worked out from the pieces processed (IS 2500 Part 1, level II); a QAP quantity overrides it. Put <b>one marker dot</b> on each sampled piece – the sample no. goes only in this record.</p>
        </div>
        {canEdit && <Button type="button" size="sm" onClick={() => { setError(''); setOpen(true); }}>New check</Button>}
      </div>
      <FormError error={error && !open ? error : ''} />

      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="min-w-full text-xs">
          <thead className="text-left text-slate-500"><tr>{['Date', 'Order', 'Machine', 'Stage', 'Mark / part', 'Section', 'Pcs', 'Sample', 'Basis', 'Instrument', 'Result', 'By', ''].map((h) => <th key={h} className="px-2 py-2">{h}</th>)}</tr></thead>
          <tbody>
            {rows.length === 0 && <tr><td colSpan={13} className="px-2 py-3 text-slate-500">No checks yet.</td></tr>}
            {rows.map((r) => (
              <Fragment key={r.id}>
                <tr className="cursor-pointer border-t border-slate-100 hover:bg-slate-50" onClick={() => setExpanded(expanded === r.id ? null : r.id)}>
                  <td className="px-2 py-1">{r.checkDate}</td>
                  <td className="px-2 py-1">{r.order ?? '–'}</td>
                  <td className="px-2 py-1">{r.machine ?? '–'}</td>
                  <td className="px-2 py-1">{r.stage}</td>
                  <td className="px-2 py-1">{[r.markNo, r.partCode].filter(Boolean).join(' / ') || '–'}</td>
                  <td className="px-2 py-1">{r.section ?? '–'}</td>
                  <td className="px-2 py-1">{r.pcsProcessed}</td>
                  <td className="px-2 py-1">{r.samples.length} / {r.sampleSize}</td>
                  <td className="px-2 py-1">{r.sampleBasis === 'IS2500' ? `IS 2500 ${r.codeLetter}` : r.sampleBasis.replace('_', ' ')}</td>
                  <td className="px-2 py-1">{r.instrumentNo ?? '–'}</td>
                  <td className="px-2 py-1"><span className={`rounded px-1.5 py-0.5 font-bold ${r.result === 'OK' ? 'bg-emerald-100 text-emerald-700' : r.result === 'NOT_OK' ? 'bg-rose-100 text-rose-700' : 'bg-amber-100 text-amber-800'}`}>{r.result === 'NOT_OK' ? 'NOT OK' : r.result}</span></td>
                  <td className="px-2 py-1">{r.createdByName}</td>
                  <td className="px-2 py-1">
                    {canEdit && <button type="button" className="text-rose-700 hover:underline" onClick={async (e) => { e.stopPropagation(); const why = prompt('Reason to delete this check?'); if (!why) return; const x = await deleteDimensionCheckAction(r.id, why); if (!x.success) setError(x.error); await load(); }}>Delete</button>}
                  </td>
                </tr>
                {expanded === r.id && (
                  <tr className="bg-slate-50">
                    <td colSpan={13} className="px-3 py-2">
                      {r.samples.map((s) => (
                        <div key={s.sampleNo} className="text-[11px]">
                          <b>Sample {s.sampleNo}</b> {s.dotMarked ? '● dot' : '(no dot)'} – {s.readings.map((x) => `${x.param}: ${x.actual ?? '–'} (${x.nominal ?? '–'} +${x.plusTol ?? 0}/−${x.minusTol ?? 0})`).join(' · ')} {s.ok === false ? <span className="font-bold text-rose-700">OUT OF LIMIT</span> : ''}
                        </div>
                      ))}
                      {r.remarks && <div className="text-[11px] text-slate-600">Remarks: {r.remarks}</div>}
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>

      {open && opts && (
        <Modal title="Random dimension check" onClose={() => setOpen(false)} wide>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <label><span className={labelCls}>Date</span><input type="date" max={today()} className={fieldCls} value={head.checkDate} onChange={(e) => setHead({ ...head, checkDate: e.target.value })} /></label>
            <label><span className={labelCls}>Order</span>
              <select className={fieldCls} value={head.orderId} onChange={(e) => setHead({ ...head, orderId: e.target.value })}>
                <option value="">–</option>
                {opts.orders.map((o) => <option key={o.id} value={o.id}>{o.poNumber}</option>)}
              </select>
            </label>
            <label><span className={labelCls}>Machine</span>
              <select className={fieldCls} value={head.machineId} onChange={(e) => setHead({ ...head, machineId: e.target.value })}>
                <option value="">–</option>
                {opts.machines.map((m) => <option key={m.id} value={m.id}>{m.code}</option>)}
              </select>
            </label>
            <label><span className={labelCls}>Stage</span>
              <select className={fieldCls} value={head.stage} onChange={(e) => setHead({ ...head, stage: e.target.value })}>
                {STAGES.map((s) => <option key={s} value={s}>{s.replace('_', ' ')}</option>)}
              </select>
            </label>
            <label><span className={labelCls}>Mark no.</span><input className={fieldCls} value={head.markNo} onChange={(e) => setHead({ ...head, markNo: e.target.value })} /></label>
            <label><span className={labelCls}>Part code</span><input className={fieldCls} value={head.partCode} onChange={(e) => setHead({ ...head, partCode: e.target.value })} /></label>
            <label><span className={labelCls}>Section</span><input className={fieldCls} value={head.section} onChange={(e) => setHead({ ...head, section: e.target.value })} /></label>
            <label><span className={labelCls}>Instrument no. (F-09)</span><input className={fieldCls} value={head.instrumentNo} onChange={(e) => setHead({ ...head, instrumentNo: e.target.value })} /><span className="text-[11px] text-slate-500">Must be approved and in calibration – <a href="/quality/lab" className="text-blue-700 underline">check F-09</a></span></label>
            <label><span className={labelCls}>Pieces processed</span><input inputMode="numeric" className={fieldCls} value={head.pcsProcessed} onChange={(e) => setHead({ ...head, pcsProcessed: e.target.value })} /></label>
            <label><span className={labelCls}>QAP qty per lot (override)</span><input inputMode="numeric" className={fieldCls} value={head.qapSampleQty} onChange={(e) => setHead({ ...head, qapSampleQty: e.target.value })} /></label>
            <label><span className={labelCls}>QAP 1 per N pcs (override)</span><input inputMode="numeric" className={fieldCls} value={head.qapPerPcs} onChange={(e) => setHead({ ...head, qapPerPcs: e.target.value })} /></label>
          </div>
          {preview && (
            <p className="mt-2 rounded-lg bg-blue-50 px-3 py-2 text-xs text-blue-900">
              <b>Check {preview.sampleSize} piece(s).</b> {preview.note} Suggested pieces (in order off the machine): {preview.positions.slice(0, 40).join(', ')}{preview.positions.length > 40 ? ' …' : ''}. One marker dot on each.
            </p>
          )}

          <h3 className="mt-3 text-xs font-bold text-slate-700">Dimensions to check (from the production drawing)</h3>
          {params.map((p, j) => (
            <div key={j} className="mt-1 grid grid-cols-5 gap-1">
              <input className={fieldCls} placeholder="Dimension" value={p.param} onChange={(e) => setParams(params.map((x, k) => (k === j ? { ...x, param: e.target.value } : x)))} />
              <input className={fieldCls} placeholder="Nominal" value={p.nominal} onChange={(e) => setParams(params.map((x, k) => (k === j ? { ...x, nominal: e.target.value } : x)))} />
              <input className={fieldCls} placeholder="+ tol" value={p.plusTol} onChange={(e) => setParams(params.map((x, k) => (k === j ? { ...x, plusTol: e.target.value } : x)))} />
              <input className={fieldCls} placeholder="− tol" value={p.minusTol} onChange={(e) => setParams(params.map((x, k) => (k === j ? { ...x, minusTol: e.target.value } : x)))} />
              <button type="button" className="text-xs text-rose-700" onClick={() => setParams(params.filter((_, k) => k !== j))}>Remove</button>
            </div>
          ))}
          <button type="button" className="mt-1 text-xs text-blue-700 hover:underline" onClick={() => setParams([...params, { param: '', nominal: '', plusTol: '', minusTol: '0' }])}>+ Add dimension</button>
          <p className="text-[11px] text-slate-500">No negative tolerance is accepted on any size: keep "− tol" 0 unless the drawing says otherwise.</p>

          {samples.length > 0 && (
            <div className="mt-3 max-h-[40vh] overflow-y-auto">
              <table className="min-w-full text-xs">
                <thead className="text-left text-slate-500"><tr><th className="px-1">Sample</th><th className="px-1">Dot</th>{params.map((p, j) => <th key={j} className="px-1">{p.param || `Dim ${j + 1}`}</th>)}<th className="px-1">Remarks</th></tr></thead>
                <tbody>
                  {samples.map((s, i) => (
                    <tr key={i} className="border-t border-slate-100">
                      <td className="px-1 font-semibold">{i + 1}</td>
                      <td className="px-1"><input type="checkbox" checked={s.dotMarked} onChange={(e) => setSamples(samples.map((x, k) => (k === i ? { ...x, dotMarked: e.target.checked } : x)))} /></td>
                      {params.map((p, j) => {
                        const ok = readingOk({ param: p.param, nominal: n(p.nominal), plusTol: n(p.plusTol), minusTol: n(p.minusTol), actual: n(s.actual[j] ?? '') });
                        return (
                          <td key={j} className="px-1">
                            <input inputMode="decimal" className={`w-20 rounded border px-1 py-0.5 ${ok === false ? 'border-rose-400 bg-rose-50' : ok ? 'border-emerald-300' : 'border-slate-200'}`} value={s.actual[j] ?? ''} onChange={(e) => setActual(i, j, e.target.value)} />
                          </td>
                        );
                      })}
                      <td className="px-1"><input className="w-32 rounded border border-slate-200 px-1 py-0.5" value={s.remarks} onChange={(e) => setSamples(samples.map((x, k) => (k === i ? { ...x, remarks: e.target.value } : x)))} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <label className="mt-2 block"><span className={labelCls}>Remarks</span><input className={fieldCls} value={head.remarks} onChange={(e) => setHead({ ...head, remarks: e.target.value })} /></label>
          <div className="mt-3"><FormError error={error} /></div>
          <div className="mt-3 flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="button" disabled={busy || !preview} onClick={() => void save()}>{busy ? 'Saving…' : 'Save check'}</Button>
          </div>
        </Modal>
      )}
    </div>
  );
}
