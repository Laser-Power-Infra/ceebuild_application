'use client';

import { useCallback, useEffect, useState } from 'react';
import { isAdminRole } from '@/lib/auth/session';
import { can } from '@/lib/auth/permissions';
import { Button } from '@/components/ui/button';
import { FormError } from '@/components/Modal';
import { addOutsideCutCheckAction, getOutsideCutAction, voidOutsideCutCheckAction } from '@/app/actions/qa';
import { receiptSample } from '@/lib/qa/outsideCutCheck';
import { blockReasons } from '@/lib/orders/poAwaited';
import type { OutsideCutView } from '../server/outsideCut';

const field = 'h-8 rounded border border-slate-300 px-2 text-xs';
type Ready = Extract<OutsideCutView, { ready: true }>;

/**
 * Outside-cut receipt check, next to the 4.1 release (Puja 08-12-2026 brief PART F, backlog 3.10): pieces cut outside
 * (job work back IN, or cut pieces received) pass hold point 4.1 by a receipt check – mark, pcs, kg, dimension sample
 * as per the QAP – and become ready for galvanising OUT. Shown for every order (no QAP = nothing to release, the check
 * alone makes them ready).
 */
export function OutsideCutPanel({ orderId, role, onChanged }: { orderId: number; role: string; onChanged?: () => void }) {
  const [view, setView] = useState<OutsideCutView | null>(null);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const empty = { lineId: '', markNo: '', pcs: '', kg: '', samplePcs: '', dimensionOk: 'OK', minDevMm: '', maxDevMm: '', sourceRef: '', note: '' };
  const [f, setF] = useState(empty);
  const load = useCallback(async () => {
    const r = await getOutsideCutAction(orderId);
    if (!r.success) return setError(r.error);
    setView(r.data);
  }, [orderId]);
  useEffect(() => {
    void load();
  }, [load]);
  if (!view) return error ? <FormError error={error} /> : null;
  const box = 'rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm';
  if (!view.ready)
    return (
      <div className={box}>
        <p className="text-sm font-bold text-slate-700">Outside-cut receipt check (hold point 4.1)</p>
        <p className="text-xs text-amber-800">Apply migration {view.migration} first (set up by the app on its next start) – until then pieces cut outside cannot be receipt-checked here.</p>
      </div>
    );
  const v: Ready = view;
  const edit = can(role, 'qa.edit');
  const admin = isAdminRole(role);
  const mark = v.marks.find((m) => m.markNo === f.markNo.trim().toUpperCase()) ?? null;
  const pcs = Number(f.pcs) || 0;
  const need = receiptSample(pcs, v.cutLine);
  const stdKg = mark?.unitWtKg && pcs ? Math.round(mark.unitWtKg * pcs * 1000) / 1000 : null;
  const rule = v.cutLine
    ? `${v.cutLine.sampling === 'N_PER_M' ? `${v.cutLine.sampleN ?? 1} per ${v.cutLine.sampleM ?? 1} pcs` : v.cutLine.sampling === 'ALL' ? 'every piece' : `${v.cutLine.sampleN ?? 1} per lot`}, tolerance −${v.cutLine.tolMinus ?? '–'} / +${v.cutLine.tolPlus ?? '–'} mm`
    : 'no active QA check line "Cut length vs drawing" – measure at least 1 piece';
  const held = v.marks.filter((m) => m.pendingOutside > 0).flatMap((m) => blockReasons('RELEASE_41', { poAwaited: false, poLines: 1, markNo: m.markNo, receiptCheckPending: m.pendingOutside }));
  // Save is never a silent disabled button: what is still missing is written next to it.
  const missing = [
    !f.markNo.trim() && 'the mark',
    !(pcs > 0) && 'pieces received',
    !(Number(f.kg) > 0) && 'kg',
    !(Number(f.samplePcs) > 0) && `pieces measured (QAP sample ${need || '–'})`,
    !f.lineId && !f.sourceRef.trim() && 'the job-work IN line or the supplier challan / GRN no.',
  ].filter(Boolean) as string[];
  const save = async () => {
    setBusy(true);
    setError('');
    setMsg('');
    const r = await addOutsideCutCheckAction(orderId, { outsideChallanLineId: f.lineId || null, markNo: f.markNo, pcs: f.pcs, kg: f.kg, samplePcs: f.samplePcs, dimensionOk: f.dimensionOk, minDevMm: f.minDevMm, maxDevMm: f.maxDevMm, sourceRef: f.sourceRef, note: f.note });
    setBusy(false);
    if (!r.success) return setError(r.error);
    setMsg(r.data.message);
    setF(empty);
    await load();
    onChanged?.();
  };
  return (
    <div id="outside-cut" className={box}>
      <p className="text-sm font-bold text-slate-700">Outside-cut receipt check (hold point 4.1)</p>
      <p className="text-xs text-slate-500">
        Pieces cut outside – fabrication job work back IN, or cut pieces received – pass 4.1 by this check: count, kg and a dimension sample as per the QAP ({rule}).
        Passed = ready for galvanising OUT{v.qap41.applies ? (v.qap41.orderReleased ? ' (4.1 is released for the whole order)' : ' and a 4.1 release is recorded for those pieces') : ' (this order has no QAP 4.1 – nothing else to release)'}. Not OK = kept as a record, not sent.
      </p>
      {held.length > 0 && (
        <ul className="mt-2 list-disc pl-5 text-xs text-rose-800">
          {held.map((h, i) => (
            <li key={i}>
              <b>{h.text}</b> {h.clears}
            </li>
          ))}
        </ul>
      )}
      {v.pending.length > 0 && (
        <table className="mt-2 min-w-full text-xs">
          <thead className="text-left text-slate-500">
            <tr>{['Job-work IN', 'Date', 'Party / process', 'Mark', 'Back', 'Checked', 'To check', ''].map((h) => <th key={h} className="px-2 py-1">{h}</th>)}</tr>
          </thead>
          <tbody>
            {v.pending.map((p) => (
              <tr key={p.lineId} className="border-t border-slate-100">
                <td className="px-2 py-1 font-semibold">{p.challanNo}</td>
                <td className="px-2 py-1">{p.challanDate?.split('-').reverse().join('-') ?? '–'}</td>
                <td className="px-2 py-1">{p.partyName} · {p.process.toLowerCase()}</td>
                <td className="px-2 py-1">{p.markNo}</td>
                <td className="px-2 py-1">{p.qtyIn}</td>
                <td className="px-2 py-1">{p.checked}</td>
                <td className="px-2 py-1 font-semibold text-rose-700">{p.open}</td>
                <td className="px-2 py-1">
                  {edit && (
                    <button type="button" className="text-blue-700 hover:underline" onClick={() => setF({ ...empty, lineId: String(p.lineId), markNo: p.markNo, pcs: String(p.open), samplePcs: String(receiptSample(p.open, v.cutLine) || '') })}>
                      Check these
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {edit && (
        <div className="mt-2 flex flex-col gap-2 rounded-lg border border-slate-200 bg-slate-50 p-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            {f.lineId ? (
              <span>
                Job-work IN line #{f.lineId}{' '}
                <button type="button" className="text-blue-700 hover:underline" onClick={() => setF({ ...f, lineId: '' })}>
                  (cut pieces inward instead)
                </button>
              </span>
            ) : (
              <input className={`${field} w-56`} placeholder="Supplier challan / GRN no. of the cut pieces" value={f.sourceRef} onChange={(e) => setF({ ...f, sourceRef: e.target.value })} />
            )}
            <input className={`${field} w-24`} list={`oc-marks-${orderId}`} placeholder="Mark" value={f.markNo} onChange={(e) => setF({ ...f, markNo: e.target.value })} />
            <datalist id={`oc-marks-${orderId}`}>
              {v.marks.map((m) => (
                <option key={m.markNo} value={m.markNo}>{`BOM ${m.bomQty} · open ${m.bomOpen}`}</option>
              ))}
            </datalist>
            <input className={`${field} w-20`} inputMode="numeric" placeholder="Pcs" value={f.pcs} onChange={(e) => setF({ ...f, pcs: e.target.value })} />
            <input className={`${field} w-24`} inputMode="decimal" placeholder={stdKg ? `kg (std ${stdKg})` : 'kg'} value={f.kg} onChange={(e) => setF({ ...f, kg: e.target.value })} />
            <input className={`${field} w-28`} inputMode="numeric" placeholder={`Measured (QAP ${need || '–'})`} value={f.samplePcs} onChange={(e) => setF({ ...f, samplePcs: e.target.value })} />
            <select className={field} value={f.dimensionOk} onChange={(e) => setF({ ...f, dimensionOk: e.target.value })} aria-label="Dimension check">
              <option value="OK">Dimension OK</option>
              <option value="NOT_OK">Dimension NOT OK</option>
            </select>
            <input className={`${field} w-24`} inputMode="decimal" placeholder="Min dev mm" value={f.minDevMm} onChange={(e) => setF({ ...f, minDevMm: e.target.value })} />
            <input className={`${field} w-24`} inputMode="decimal" placeholder="Max dev mm" value={f.maxDevMm} onChange={(e) => setF({ ...f, maxDevMm: e.target.value })} />
            <input className={`${field} w-48`} placeholder="Note" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} />
            <Button type="button" size="sm" disabled={busy || missing.length > 0} onClick={() => void save()}>
              {busy ? 'Saving…' : 'Save receipt check'}
            </Button>
          </div>
          {mark && <p className="text-slate-600">Mark {mark.markNo}: BOM {mark.bomQty} · made in-house {mark.madeInHouse} · passed outside-cut {mark.passedOutside} · sent for galvanising {mark.sentOut} · can still come in {mark.bomOpen}</p>}
          {missing.length > 0 && <p className="text-amber-800">To save, give: {missing.join(', ')}.</p>}
        </div>
      )}
      {!edit && <p className="mt-2 text-xs text-slate-500">QC records the receipt check (your login cannot).</p>}
      <FormError error={error} />
      {msg && <p className="mt-1 text-xs font-semibold text-emerald-700" role="status">{msg}</p>}
      {v.checks.length > 0 && (
        <table className="mt-2 min-w-full text-xs">
          <thead className="text-left text-slate-500">
            <tr>{['Date', 'Mark', 'Pcs', 'Kg (std)', 'Measured', 'Result', '4.1 release', 'Source', 'By', ''].map((h) => <th key={h} className="px-2 py-1">{h}</th>)}</tr>
          </thead>
          <tbody>
            {v.checks.map((c) => (
              <tr key={c.id} className={`border-t border-slate-100 ${c.voided ? 'text-slate-400 line-through' : ''}`}>
                <td className="px-2 py-1">{c.checkedAt.slice(0, 10).split('-').reverse().join('-')}</td>
                <td className="px-2 py-1 font-semibold">{c.markNo}</td>
                <td className="px-2 py-1">{c.pcs}</td>
                <td className="px-2 py-1">{c.kg}{c.stdKg ? ` (${c.stdKg})` : ''}</td>
                <td className="px-2 py-1">{c.samplePcs} / {c.requiredSample}{c.minDevMm != null || c.maxDevMm != null ? ` · ${c.minDevMm ?? '–'} … ${c.maxDevMm ?? '–'} mm` : ''}</td>
                <td className={`px-2 py-1 font-semibold ${c.passed ? 'text-emerald-700' : 'text-rose-700'}`} title={c.note ?? ''}>{c.passed ? 'Passed' : 'Not passed'}{c.note ? ` – ${c.note}` : ''}</td>
                <td className="px-2 py-1">{c.releaseNo ?? '–'}</td>
                <td className="px-2 py-1">{c.sourceRef ?? '–'}</td>
                <td className="px-2 py-1">{c.checkedByName ?? '–'}{c.voidReason ? ` (void: ${c.voidReason})` : ''}</td>
                <td className="px-2 py-1">
                  {admin && !c.voided && (
                    <button
                      type="button"
                      className="text-rose-700 hover:underline"
                      onClick={async () => {
                        const why = window.prompt('Void this receipt check (its 4.1 release is voided too)? Give the reason.');
                        if (!why) return;
                        const r = await voidOutsideCutCheckAction(c.id, why);
                        if (!r.success) return setError(r.error);
                        await load();
                        onChanged?.();
                      }}
                    >
                      Void
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
