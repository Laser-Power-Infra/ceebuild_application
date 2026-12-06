'use client';

import { isAdminRole } from '@/lib/auth/session';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { can } from '@/lib/auth/permissions';
import { dailyOptionsAction, dailyOrderOptionsAction, listDailyAction, mapManualAction, previewDailyAction, saveDailyAction } from '@/app/actions/dailyProduction';
import { MANUAL_LABEL } from '@/lib/planning/dailyEntry';
import { SHIFTS } from '../columns';
import { EMPTY_LABOUR, LabourPicker, labourMissing } from './LabourPicker';
import type { DailyList, DailyOptions, DailyOrderOptions, DailyPreview } from '../dailyEntryTypes';

// Daily production entry, phone screen (Puja 30-11, items 10 + 6): one column, large touch targets.

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const kg = (v: number | null | undefined) => (v === null || v === undefined ? '–' : v.toLocaleString('en-IN', { maximumFractionDigits: 1 }));
const field = 'block h-12 w-full rounded-lg border border-slate-300 bg-white px-3 text-base text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-200 disabled:bg-slate-100';
const label = 'mb-1 block text-sm font-semibold text-slate-700';
const bigBtn = 'h-12 w-full rounded-lg px-4 text-base font-semibold disabled:opacity-50';

const EMPTY = { orderId: '', machineId: '', operation: '', sectionKey: '', lengthMm: '', manualMarkNo: '', pieces: '', source: 'NEW_BAR', stockId: '', operatorName: '', remarks: '', date: today(), shift: 'A', overrideReason: '' };

export function DailyEntryPage({ role }: { role: string }) {
  const canEdit = can(role, 'productionEntry.edit'); // shop floor only, never office (05-12-2026)
  const [opts, setOpts] = useState<DailyOptions | null>(null);
  const [ord, setOrd] = useState<DailyOrderOptions | null>(null);
  const [v, setV] = useState({ ...EMPTY });
  // In-house / contractor labour (user 05-12-2026); kept for the next entry.
  const [labour, setLabour] = useState(EMPTY_LABOUR);
  const [preview, setPreview] = useState<DailyPreview | null>(null);
  const [split, setSplit] = useState<Record<number, string>>({});
  const [confirmExcess, setConfirmExcess] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'red' | 'green'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const photo = useRef<HTMLInputElement>(null);
  const [list, setList] = useState<DailyList | null>(null);
  const [flt, setFlt] = useState({ from: today(), to: today(), machineId: '', orderId: '' });

  const loadOpts = useCallback(() => void dailyOptionsAction().then((r) => (r.success ? setOpts(r.data) : setMsg({ tone: 'red', text: r.error }))), []);
  useEffect(loadOpts, [loadOpts]);
  const loadOrder = useCallback((id: string) => {
    setOrd(null);
    if (!id) return;
    void dailyOrderOptionsAction(id).then((r) => (r.success ? setOrd(r.data) : setMsg({ tone: 'red', text: r.error })));
  }, []);
  useEffect(() => loadOrder(v.orderId), [v.orderId, loadOrder]);
  const loadList = useCallback(() => void listDailyAction(flt).then((r) => (r.success ? setList(r.data) : setMsg({ tone: 'red', text: r.error }))), [flt]);
  useEffect(loadList, [loadList]);

  const machine = opts?.machines.find((m) => String(m.id) === v.machineId);
  const section = ord?.sections.find((s) => s.sectionKey === v.sectionKey);
  const len = section?.lengths.find((l) => String(l.lengthMm) === v.lengthMm);
  const manual = !!ord && !ord.hasBom;
  const stock = useMemo(() => (ord?.stock ?? []).filter((s) => !v.sectionKey || s.sectionKey === v.sectionKey || s.reserved), [ord, v.sectionKey]);

  const set = (k: keyof typeof EMPTY, val: string) => {
    setV((s) => {
      const n = { ...s, [k]: val };
      if (k === 'machineId') n.operation = opts?.machines.find((m) => String(m.id) === val)?.operation ?? '';
      if (k === 'orderId') Object.assign(n, { sectionKey: '', lengthMm: '', manualMarkNo: '', stockId: '' });
      if (k === 'sectionKey') Object.assign(n, { lengthMm: '', stockId: '' });
      if (k === 'source' && val !== 'OLD_STOCK') n.stockId = '';
      return n;
    });
    if (!['operatorName', 'remarks', 'overrideReason'].includes(k)) setPreview(null);
  };

  const input = (withSplit: boolean) => ({
    ...v,
    ...labour,
    ...(withSplit && preview && preview.basis !== 'MANUAL' ? { split: preview.split.map((s) => ({ jobLineId: s.jobLineId, pieces: Number(split[s.jobLineId] ?? 0) || 0 })) } : {}),
  });
  const splitChanged = preview ? preview.split.some((s) => String(s.pieces) !== (split[s.jobLineId] ?? '0')) : false;
  const typed = Object.values(split).reduce((a, x) => a + (Number(x) || 0), 0);
  const excessNow = preview && preview.basis !== 'MANUAL' ? Math.max(0, (Number(v.pieces) || 0) - typed) : 0;

  const check = async () => {
    setBusy(true);
    setMsg(null);
    const r = await previewDailyAction(input(!!preview && splitChanged));
    setBusy(false);
    if (!r.success) {
      setPreview(null);
      return setMsg({ tone: 'red', text: r.error });
    }
    setPreview(r.data);
    setSplit(Object.fromEntries(r.data.split.map((s) => [s.jobLineId, String(s.pieces)])));
    setConfirmExcess(false);
  };

  const save = async () => {
    if (!preview) return check();
    const lm = labourMissing(labour);
    if (lm) return setMsg({ tone: 'red', text: lm });
    setBusy(true);
    setMsg(null);
    const fd = new FormData();
    fd.set('input', JSON.stringify({ ...input(true), confirmExcess }));
    const f = photo.current?.files?.[0];
    if (f) fd.set('photo', f);
    const r = await saveDailyAction(fd);
    setBusy(false);
    if (!r.success) return setMsg({ tone: 'red', text: r.error });
    setMsg({ tone: 'green', text: r.data.status === 'MANUAL' ? `Saved as "${MANUAL_LABEL}" (#${r.data.id}).` : `Saved #${r.data.id}: ${r.data.marks.join(', ') || 'no mark'}${r.data.excess ? ` · ${r.data.excess} excess` : ''}.` });
    setPreview(null);
    setV((s) => ({ ...s, pieces: '', manualMarkNo: '', remarks: '' }));
    if (photo.current) photo.current.value = '';
    loadOpts();
    loadOrder(v.orderId);
    loadList();
  };

  const mapNow = async (orderId: string) => {
    setBusy(true);
    const r = await mapManualAction(orderId);
    setBusy(false);
    if (!r.success) return setMsg({ tone: 'red', text: r.error });
    setMsg({ tone: r.data.left ? 'red' : 'green', text: `${r.data.mapped} entr${r.data.mapped === 1 ? 'y' : 'ies'} mapped, ${r.data.left} left.${r.data.notes.length ? ` ${r.data.notes.slice(0, 5).join(' ')}` : ''}` });
    loadOpts();
    loadOrder(orderId);
    loadList();
  };

  const exportHref = `/api/production/daily/export?${new URLSearchParams(Object.entries(flt).filter(([, x]) => x)).toString()}`;

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-4 pb-24">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">Daily production entry</h1>
        <p className="text-sm text-slate-500">Machine, order, section, cut length and pieces. Client, mark, BOM line, drawing and weight are filled in by the app.</p>
        {!!opts?.unmapped && (
          <p className="mt-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-900">
            {opts.unmapped} entr{opts.unmapped === 1 ? 'y' : 'ies'} "{MANUAL_LABEL}" (BOM not loaded yet).
          </p>
        )}
      </div>

      {msg && (
        <div role="status" className={`rounded-lg border px-3 py-3 text-sm font-semibold ${msg.tone === 'red' ? 'border-rose-200 bg-rose-50 text-rose-700' : 'border-emerald-200 bg-emerald-50 text-emerald-700'}`}>
          {msg.text}
        </div>
      )}

      {canEdit ? (
        <section className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={label} htmlFor="de-date">Date</label>
              <input id="de-date" type="date" max={today()} className={field} value={v.date} onChange={(e) => set('date', e.target.value)} />
            </div>
            <div>
              <span className={label}>Shift</span>
              <div className="grid grid-cols-3 gap-1">
                {SHIFTS.map((s) => (
                  <button key={s} type="button" onClick={() => set('shift', s)} className={`h-12 rounded-lg border text-base font-semibold ${v.shift === s ? 'border-blue-600 bg-blue-600 text-white' : 'border-slate-300 bg-white text-slate-700'}`}>
                    {s}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div>
            <label className={label} htmlFor="de-machine">Machine</label>
            <select id="de-machine" className={field} value={v.machineId} onChange={(e) => set('machineId', e.target.value)}>
              <option value="">Choose the machine…</option>
              {(opts?.machines ?? []).map((m) => (
                <option key={m.id} value={m.id}>{m.code} · {m.opLabel}</option>
              ))}
            </select>
          </div>
          <div>
            <label className={label} htmlFor="de-op">Operation {machine && v.operation !== machine.operation ? <span className="text-amber-700">(changed from {machine.opLabel})</span> : null}</label>
            <select id="de-op" className={field} value={v.operation} onChange={(e) => set('operation', e.target.value)} disabled={!machine}>
              <option value="">{machine ? 'Choose…' : 'Machine first'}</option>
              {(opts?.operations ?? []).map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </select>
          </div>

          <div>
            <label className={label} htmlFor="de-order">PO / order</label>
            <select id="de-order" className={field} value={v.orderId} onChange={(e) => set('orderId', e.target.value)}>
              <option value="">Choose the order…</option>
              {(opts?.orders ?? []).map((o) => (
                <option key={o.id} value={o.id}>
                  {o.poNumber} · {o.client}{o.hasPlan ? '' : o.hasBom ? ' · BOM' : ' · no BOM (manual)'}{o.unmapped ? ` · ${o.unmapped} to map` : ''}
                </option>
              ))}
            </select>
            {ord && (
              <p className="mt-1 text-sm text-slate-600">
                {ord.order.client ?? '–'} · {[ord.order.projectRef, ord.order.state].filter(Boolean).join(' · ') || <span className="text-amber-700">project ref. / state missing</span>}
                {ord.hasBom ? ` · BOM ${ord.bomStatus === 'CORRECT' ? '✓' : 'draft'}${ord.boughtOutLines ? `, ${ord.boughtOutLines} bought-out lines` : ''}` : ''}
              </p>
            )}
          </div>

          {ord && ord.unmapped > 0 && (
            <div className="flex items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
              <span>{ord.unmapped} entr{ord.unmapped === 1 ? 'y' : 'ies'} of this order "{MANUAL_LABEL}".</span>
              {ord.hasBom && (
                <button type="button" disabled={busy} onClick={() => void mapNow(v.orderId)} className="h-10 shrink-0 rounded-lg bg-amber-600 px-3 font-semibold text-white">
                  Map now
                </button>
              )}
            </div>
          )}

          {manual ? (
            <>
              <p className="rounded-lg bg-slate-100 px-3 py-2 text-sm text-slate-700">BOM of this order is not loaded yet: type the mark no. and length. The entry is saved as "{MANUAL_LABEL}" and mapped when the BOM is loaded.</p>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={label} htmlFor="de-mark">Mark no.</label>
                  <input id="de-mark" className={field} value={v.manualMarkNo} onChange={(e) => set('manualMarkNo', e.target.value.toUpperCase())} autoCapitalize="characters" />
                </div>
                <div>
                  <label className={label} htmlFor="de-len-m">Cut length (mm)</label>
                  <input id="de-len-m" inputMode="numeric" className={field} value={v.lengthMm} onChange={(e) => set('lengthMm', e.target.value.replace(/\D/g, ''))} />
                </div>
              </div>
            </>
          ) : (
            ord && (
              <>
                <div>
                  <label className={label} htmlFor="de-section">Section</label>
                  <select id="de-section" className={field} value={v.sectionKey} onChange={(e) => set('sectionKey', e.target.value)}>
                    <option value="">{ord.sections.length ? 'Choose…' : 'No section in the BOM'}</option>
                    {ord.sections.map((s) => (
                      <option key={s.sectionKey} value={s.sectionKey}>{s.label}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={label} htmlFor="de-length">Cut length (mm)</label>
                  <select id="de-length" className={field} value={v.lengthMm} onChange={(e) => set('lengthMm', e.target.value)} disabled={!section}>
                    <option value="">{section ? 'Choose…' : 'Section first'}</option>
                    {(section?.lengths ?? []).map((l) => (
                      <option key={l.lengthMm} value={l.lengthMm}>
                        {l.lengthMm} mm · {l.marks.slice(0, 4).join(', ')}{l.marks.length > 4 ? '…' : ''}{l.planPending ? ` · ${l.planPending} in plan` : ` · BOM ${l.bomQty}`}
                      </option>
                    ))}
                  </select>
                  {len && len.marks.length > 1 && <p className="mt-1 text-sm text-blue-700">This length is used by {len.marks.length} marks: the split is shown before saving.</p>}
                </div>
              </>
            )
          )}

          <div>
            <label className={label} htmlFor="de-pieces">Pieces produced</label>
            <input id="de-pieces" inputMode="numeric" className={`${field} text-xl font-semibold`} value={v.pieces} onChange={(e) => set('pieces', e.target.value.replace(/\D/g, ''))} />
          </div>

          <div>
            <span className={label}>Source</span>
            <div className="grid grid-cols-2 gap-2">
              {[
                ['OLD_STOCK', 'Old stock line'],
                ['NEW_BAR', 'New material bar'],
              ].map(([k, t]) => (
                <button key={k} type="button" onClick={() => set('source', k)} className={`h-12 rounded-lg border text-sm font-semibold ${v.source === k ? 'border-blue-600 bg-blue-600 text-white' : 'border-slate-300 bg-white text-slate-700'}`}>
                  {t}
                </button>
              ))}
            </div>
            {v.source === 'OLD_STOCK' && (
              <select aria-label="Stock line" className={`${field} mt-2`} value={v.stockId} onChange={(e) => set('stockId', e.target.value)}>
                <option value="">Stock line (optional)…</option>
                {stock.map((s) => (
                  <option key={s.id} value={s.id}>#{s.id} {s.label}</option>
                ))}
              </select>
            )}
          </div>

          <LabourPicker value={labour} onChange={setLabour} big idPrefix="de" />
          <div>
            <label className={label} htmlFor="de-operator">Operator name</label>
            <input id="de-operator" maxLength={100} className={field} value={v.operatorName} onChange={(e) => set('operatorName', e.target.value)} />
          </div>
          <div>
            <label className={label} htmlFor="de-remarks">Remarks</label>
            <input id="de-remarks" maxLength={1000} className={field} value={v.remarks} onChange={(e) => set('remarks', e.target.value)} />
          </div>
          <div>
            <label className={label} htmlFor="de-photo">Photo (optional)</label>
            <input id="de-photo" ref={photo} type="file" accept="image/*" capture="environment" className="block w-full text-sm file:mr-3 file:h-12 file:rounded-lg file:border-0 file:bg-slate-200 file:px-4 file:font-semibold" />
          </div>

          {preview && (
            <div className="rounded-lg border border-slate-200">
              <div className="border-b border-slate-100 bg-slate-50 px-3 py-2 text-sm">
                <b>{preview.basis === 'MANUAL' ? MANUAL_LABEL : preview.basis === 'PLAN' ? 'Mapped to the cutting plan' : 'Mapped to the BOM (no plan line yet)'}</b>
                <div className="text-slate-600">
                  PO {preview.order.poNumber} · {preview.order.client ?? '–'} · {[preview.order.projectRef, preview.order.state].filter(Boolean).join(' · ')}
                </div>
                {preview.basis !== 'MANUAL' && (
                  <div className="text-slate-600">
                    {preview.machineCode} · {preview.operation} · {preview.sectionLabel} @ {v.lengthMm} mm · {kg(preview.totalKg)} kg
                  </div>
                )}
                {preview.planHold.length > 0 && <div className="text-amber-800">Plan lines on hold ({preview.planHold.slice(0, 3).join('; ')}): recorded against the BOM marks; the job card is booked when the hold clears.</div>}
                {preview.basis === 'MANUAL' && <div className="text-slate-600">Mark {preview.manualMarkNo} · {v.lengthMm} mm × {v.pieces}</div>}
              </div>
              {preview.split.map((s) => (
                <div key={s.jobLineId} className={`flex flex-col gap-1 border-t border-slate-100 px-3 py-2 text-sm ${s.holdReason ? 'bg-amber-50' : ''}`}>
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <b className="text-base">{s.markNo}</b>
                      {s.partCode && <span className="ml-2 rounded bg-indigo-100 px-1.5 py-0.5 text-xs font-semibold text-indigo-800">{s.partCode}</span>}
                    </div>
                    <input
                      aria-label={`Pieces for ${s.markNo}`}
                      inputMode="numeric"
                      disabled={!!s.holdReason}
                      className="h-12 w-24 rounded-lg border border-slate-300 px-2 text-right text-lg font-semibold tabular-nums"
                      value={split[s.jobLineId] ?? '0'}
                      onChange={(e) => setSplit((x) => ({ ...x, [s.jobLineId]: e.target.value.replace(/\D/g, '') }))}
                    />
                  </div>
                  <div className="text-slate-600">{s.bomLine ?? s.memberName ?? '–'}</div>
                  <div className="text-slate-600">
                    Drawing {s.drawingNo ?? s.bomDrawing ?? '–'}{s.drawingRev ? ` rev ${s.drawingRev}` : ''} · unit {kg(s.unitWtKg)} kg · total {kg(s.unitWtKg === null ? null : s.unitWtKg * (Number(split[s.jobLineId]) || 0))} kg
                  </div>
                  <div className="text-slate-600">
                    Pending {s.pending} → balance after {Math.max(0, s.pending - (Number(split[s.jobLineId]) || 0))}
                    {s.jobNo !== 'BOM' ? ` · job ${s.jobNo}${s.cardNo ? ` / ${s.cardNo}` : ''}` : ''}
                  </div>
                  {s.holdReason && <div className="font-semibold text-amber-800">HOLD: {s.holdReason}</div>}
                </div>
              ))}
              {preview.split.length > 1 && <p className="border-t border-slate-100 px-3 py-2 text-sm text-blue-700">One length, several marks: check the split{splitChanged ? ' (changed by hand, logged)' : ''} and confirm.</p>}
              {excessNow > 0 && (
                <label className="flex items-start gap-3 border-t border-amber-200 bg-amber-50 px-3 py-3 text-sm text-amber-900">
                  <input type="checkbox" className="mt-0.5 h-6 w-6" checked={confirmExcess} onChange={(e) => setConfirmExcess(e.target.checked)} />
                  <span><b>Excess – not required: {excessNow} piece(s).</b> Not allocated to any mark{preview.basis === 'PLAN' ? '; kept as stock / WIP' : ''}.</span>
                </label>
              )}
              {preview.cuttingHeld.length > 0 && (
                <div className="border-t border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800" role="alert">
                  <p className="font-semibold">Cutting held: {preview.cuttingHeld.join('; ')}</p>
                  {isAdminRole(role) && <input aria-label="Admin override reason" placeholder="Admin override reason (logged)" className={`${field} mt-2`} value={v.overrideReason} onChange={(e) => set('overrideReason', e.target.value)} />}
                </div>
              )}
            </div>
          )}

          <div className="sticky bottom-2 z-10 grid grid-cols-2 gap-2 rounded-xl bg-white/95 py-1">
            <button type="button" className={`${bigBtn} border border-slate-300 bg-white text-slate-800`} disabled={busy || !v.machineId || !v.orderId || !v.lengthMm || !v.pieces} onClick={() => void check()}>
              {preview ? 'Re-check' : 'Show split'}
            </button>
            <button type="button" className={`${bigBtn} bg-blue-600 text-white`} disabled={busy || !preview || (excessNow > 0 && !confirmExcess)} onClick={() => void save()}>
              {busy ? 'Saving…' : 'Confirm & save'}
            </button>
          </div>
        </section>
      ) : (
        <p className="rounded-lg border border-slate-200 bg-white px-3 py-3 text-sm text-slate-600">Sign in as production to add entries.</p>
      )}

      <section className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-lg font-semibold text-slate-900">Entries</h2>
          <a href={exportHref} className="flex h-11 items-center rounded-lg border border-slate-300 px-3 text-sm font-semibold text-slate-800">Excel</a>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <input aria-label="From" type="date" className={field} value={flt.from} onChange={(e) => setFlt((f) => ({ ...f, from: e.target.value, to: e.target.value > f.to ? e.target.value : f.to }))} />
          <input aria-label="To" type="date" className={field} value={flt.to} onChange={(e) => setFlt((f) => ({ ...f, to: e.target.value }))} />
          <select aria-label="Machine filter" className={field} value={flt.machineId} onChange={(e) => setFlt((f) => ({ ...f, machineId: e.target.value }))}>
            <option value="">All machines</option>
            {(opts?.machines ?? []).map((m) => (
              <option key={m.id} value={m.id}>{m.code}</option>
            ))}
          </select>
          <select aria-label="Order filter" className={field} value={flt.orderId} onChange={(e) => setFlt((f) => ({ ...f, orderId: e.target.value }))}>
            <option value="">All orders</option>
            {(opts?.orders ?? []).map((o) => (
              <option key={o.id} value={o.id}>{o.poNumber}</option>
            ))}
          </select>
        </div>

        {list && (
          <>
            <div className="flex flex-wrap gap-3 text-sm">
              <span className="rounded-lg bg-slate-100 px-3 py-2"><b>{list.rows.length}</b> entries</span>
              <span className="rounded-lg bg-slate-100 px-3 py-2"><b>{list.rows.reduce((a, r) => a + r.pieces, 0)}</b> pcs</span>
              <span className="rounded-lg bg-slate-100 px-3 py-2"><b>{(list.rows.reduce((a, r) => a + (r.wtKg ?? 0), 0) / 1000).toFixed(3)}</b> MT</span>
              {list.unmapped > 0 && <span className="rounded-lg bg-amber-100 px-3 py-2 text-amber-900"><b>{list.unmapped}</b> to map</span>}
            </div>
            <ul className="flex flex-col divide-y divide-slate-100">
              {list.rows.map((r) => (
                <li key={r.id} className="py-2 text-sm">
                  <div className="flex justify-between gap-2">
                    <b>{r.machineCode} · {r.sectionLabel ?? '–'} @ {r.lengthMm} × {r.pieces}</b>
                    <span className="text-slate-500">{r.date} {r.shift}</span>
                  </div>
                  <div className="text-slate-600">PO {r.poNumber} · {r.marks}</div>
                  <div className="text-slate-500">
                    {r.operation} · {kg(r.wtKg)} kg · {r.source === 'OLD_STOCK' ? `old stock${r.stockId ? ` #${r.stockId}` : ''}` : 'new bar'}{` · ${r.labour}`}{r.operatorName ? ` · ${r.operatorName}` : ''}
                    {r.photoKey && (
                      <>
                        {' · '}
                        <a className="text-blue-700 underline" href={`/api/attachments/${encodeURIComponent(r.photoKey)}`} target="_blank" rel="noreferrer">photo</a>
                      </>
                    )}
                  </div>
                  {r.status === 'MANUAL' && r.mapNote && <div className="text-amber-800">{r.mapNote}</div>}
                </li>
              ))}
              {!list.rows.length && <li className="py-3 text-sm text-slate-500">No entries for these filters.</li>}
            </ul>

            <h3 className="mt-2 text-base font-semibold text-slate-900">Per machine per day</h3>
            <table className="w-full text-sm">
              <thead className="text-left text-slate-500">
                <tr><th className="py-1">Date</th><th>Machine</th><th className="text-right">Pcs</th><th className="text-right">MT</th></tr>
              </thead>
              <tbody>
                {list.totals.map((t) => (
                  <tr key={`${t.date}|${t.machineCode}`} className="border-t border-slate-100">
                    <td className="py-1">{t.date}</td><td>{t.machineCode}</td><td className="text-right tabular-nums">{t.pieces}</td>
                    <td className="text-right tabular-nums">{t.mt.toFixed(3)}{t.kgMissing ? '*' : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            {list.progress && (
              <>
                <h3 className="mt-2 text-base font-semibold text-slate-900">Done vs pending per mark (cutting)</h3>
                <div className="max-h-96 overflow-auto">
                  <table className="w-full text-sm">
                    <thead className="sticky top-0 bg-white text-left text-slate-500">
                      <tr><th className="py-1">Mark</th><th className="text-right">BOM</th><th className="text-right">Done</th><th className="text-right">Pending</th></tr>
                    </thead>
                    <tbody>
                      {list.progress.map((p) => (
                        <tr key={p.markNo} className="border-t border-slate-100">
                          <td className="py-1">{p.markNo}{p.lengthMm ? <span className="text-slate-500"> {p.lengthMm}</span> : null}{p.manual ? <span className="text-amber-700"> ({p.manual} manual)</span> : null}</td>
                          <td className="text-right tabular-nums">{p.required}</td>
                          <td className="text-right tabular-nums">{p.done}</td>
                          <td className={`text-right tabular-nums ${p.pending ? 'font-semibold' : 'text-emerald-700'}`}>{p.pending}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </>
        )}
      </section>
    </div>
  );
}
