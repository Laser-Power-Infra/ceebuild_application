'use client';

import { isAdminRole } from '@/lib/auth/session';
import { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { FormError, Modal, fieldCls, labelCls } from '@/components/Modal';
import { closeNcrAction, listNcrsAction, raiseNcrAction, voidNcrAction } from '@/app/actions/qa';
import { can } from '@/lib/auth/permissions';
import { NCR_DISPOSITIONS, NCR_DISPOSITION_LABEL, type NcrDisposition } from '@/lib/qa/limits';
import { LOT_TYPE_LABEL, type QaLotType } from '@/lib/qa/forms';
import type { NcrView } from '../server/phase2';
import type { LotOption } from '../server/service';
import { worksOrderNo } from '@/lib/orders/worksOrder';

const today = () => new Date().toISOString().slice(0, 10);
const STATUS_TONE: Record<string, string> = { OPEN: 'bg-rose-100 text-rose-700', CLOSED: 'bg-emerald-100 text-emerald-700', VOID: 'bg-slate-100 text-slate-500' };

/**
 * NCR register (F-10): one order (order tab) or all orders (/production/ncr). Out-of-limit readings
 * raise NCRs automatically; open NCRs block the lot's inspection call until closed.
 */
export function NcrRegister({ orderId, role, lotOptions, onChanged }: { orderId?: number; role: string; lotOptions?: LotOption[]; onChanged?: () => void }) {
  const canEdit = can(role, 'qa.edit');
  const [rows, setRows] = useState<NcrView[]>([]);
  const [status, setStatus] = useState(orderId ? 'ALL' : 'OPEN');
  const [error, setError] = useState('');
  const [closing, setClosing] = useState<NcrView | null>(null);
  const [raising, setRaising] = useState(false);

  const load = useCallback(async () => {
    const r = await listNcrsAction({ orderId: orderId ?? null, status });
    if (!r.success) return setError(r.error);
    setRows(r.data);
  }, [orderId, status]);
  useEffect(() => {
    void load();
  }, [load]);
  const changed = async () => {
    await load();
    onChanged?.();
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-white">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-3">
        <div>
          <p className="text-sm font-bold text-slate-700">NCR register (F-10)</p>
          <p className="text-xs text-slate-500">Raised automatically when a reading is outside its acceptance limit (QA check lines). An open NCR blocks the inspection call of its lot / mark.</p>
        </div>
        <div className="flex items-center gap-2">
          <select aria-label="Status" className="rounded-lg border border-slate-200 px-2 py-1 text-xs" value={status} onChange={(e) => setStatus(e.target.value)}>
            {['OPEN', 'CLOSED', 'VOID', 'ALL'].map((s) => (
              <option key={s} value={s}>{s === 'ALL' ? 'All' : s.charAt(0) + s.slice(1).toLowerCase()}</option>
            ))}
          </select>
          {canEdit && orderId && (
            <Button type="button" size="sm" variant="outline" onClick={() => setRaising(true)}>
              Raise NCR
            </Button>
          )}
        </div>
      </div>
      <FormError error={error && !closing && !raising ? error : ''} />
      <div className="overflow-x-auto">
        <table className="mt-2 min-w-full text-xs">
          <thead className="text-left text-slate-500">
            <tr>
              {['NCR no.', ...(orderId ? [] : ['Order']), 'Raised', 'Lot', 'Mark', 'Defect', 'Disposition', 'Root cause / action', 'Status', ''].map((h) => (
                <th key={h} className="px-3 py-2">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={10} className="px-3 py-3 text-slate-500">No NCR.</td>
              </tr>
            )}
            {rows.map((r) => (
              <tr key={r.id} className="border-t border-slate-100 align-top">
                <td className="whitespace-nowrap px-3 py-2 font-semibold">
                  {r.ncrNo}
                  <div className="font-normal text-slate-400">{r.auto ? 'auto' : 'manual'}{r.qaRecordId ? <> · <a className="text-blue-700 hover:underline" href={`/qa-form/${r.qaRecordId}`} target="_blank" rel="noreferrer">record</a></> : null}</div>
                </td>
                {!orderId && (
                  // Rule 241 (Puja 11-12-2026): the QC register names the order by its works order no. – no PO / client.
                  <td className="px-3 py-2"><a className="font-semibold text-blue-700 hover:underline" href={`/factory/qc?order=${r.orderId}`}>{worksOrderNo(r.orderId)}</a></td>
                )}
                <td className="whitespace-nowrap px-3 py-2">{r.raisedDate}</td>
                <td className="px-3 py-2">{LOT_TYPE_LABEL[r.lotType as QaLotType] ?? r.lotType}<div className="text-slate-400">{r.lotLabel}</div></td>
                <td className="px-3 py-2">{r.markNo ?? '–'}</td>
                <td className="max-w-xs px-3 py-2">{r.defect}</td>
                <td className="px-3 py-2">{r.disposition ? NCR_DISPOSITION_LABEL[r.disposition as NcrDisposition] ?? r.disposition : '–'}{r.dispositionApprovedBy ? <div className="text-slate-400">approved: {r.dispositionApprovedBy}</div> : null}</td>
                <td className="max-w-xs px-3 py-2">{r.rootCause ?? '–'}{r.correctiveAction ? <div className="text-slate-500">→ {r.correctiveAction}</div> : null}{r.closedDate ? <div className="text-slate-400">closed {r.closedDate} by {r.closedByName}</div> : null}{r.voidReason ? <div className="text-slate-400">void: {r.voidReason}</div> : null}</td>
                <td className="px-3 py-2"><span className={`rounded px-1.5 py-0.5 font-bold ${STATUS_TONE[r.status] ?? ''}`}>{r.status}</span></td>
                <td className="whitespace-nowrap px-3 py-2">
                  {canEdit && r.status === 'OPEN' && (
                    <button type="button" className="mr-2 font-semibold text-blue-700 hover:underline" onClick={() => { setError(''); setClosing(r); }}>Close</button>
                  )}
                  {isAdminRole(role) && r.status !== 'VOID' && (
                    <button
                      type="button"
                      className="text-rose-700 hover:underline"
                      onClick={async () => {
                        const why = window.prompt('Void this NCR (raised in error)? Give the reason.');
                        if (!why) return;
                        const res = await voidNcrAction(r.id, why);
                        if (!res.success) return setError(res.error);
                        await changed();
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
      </div>
      {closing && <CloseNcrModal ncr={closing} onClose={() => setClosing(null)} onSaved={async () => { setClosing(null); await changed(); }} />}
      {raising && orderId && <RaiseNcrModal orderId={orderId} lotOptions={lotOptions ?? []} onClose={() => setRaising(false)} onSaved={async () => { setRaising(false); await changed(); }} />}
    </div>
  );
}

function CloseNcrModal({ ncr, onClose, onSaved }: { ncr: NcrView; onClose: () => void; onSaved: () => void }) {
  const [v, setV] = useState({ disposition: '', approvedBy: '', rootCause: '', correctiveAction: '', closedDate: today() });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setV((s) => ({ ...s, [k]: e.target.value }));
  return (
    <Modal title={`Close ${ncr.ncrNo}`} onClose={onClose}>
      <form
        className="flex flex-col gap-3"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          const r = await closeNcrAction(ncr.id, v);
          setBusy(false);
          if (!r.success) return setError(r.error);
          onSaved();
        }}
      >
        <p className="text-xs text-slate-600">{ncr.defect}</p>
        <div>
          <label className={labelCls} htmlFor="ncr-disp">Disposition</label>
          <select id="ncr-disp" required className={fieldCls} value={v.disposition} onChange={set('disposition')}>
            <option value="">Choose…</option>
            {NCR_DISPOSITIONS.map((d) => (
              <option key={d} value={d}>{NCR_DISPOSITION_LABEL[d]}</option>
            ))}
          </select>
        </div>
        <div>
          <label className={labelCls} htmlFor="ncr-appr">Approved by {v.disposition === 'USE_AS_IS' ? '(required: who / client letter ref.)' : '(optional)'}</label>
          <input id="ncr-appr" className={fieldCls} maxLength={300} value={v.approvedBy} onChange={set('approvedBy')} />
        </div>
        <div>
          <label className={labelCls} htmlFor="ncr-rc">Root cause</label>
          <textarea id="ncr-rc" required rows={2} className={fieldCls} maxLength={2000} value={v.rootCause} onChange={set('rootCause')} />
        </div>
        <div>
          <label className={labelCls} htmlFor="ncr-ca">Corrective action</label>
          <textarea id="ncr-ca" required rows={2} className={fieldCls} maxLength={2000} value={v.correctiveAction} onChange={set('correctiveAction')} />
        </div>
        <div>
          <label className={labelCls} htmlFor="ncr-date">Closed date</label>
          <input id="ncr-date" type="date" required className={fieldCls} value={v.closedDate} onChange={set('closedDate')} />
        </div>
        <FormError error={error} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Close NCR'}</Button>
        </div>
      </form>
    </Modal>
  );
}

function RaiseNcrModal({ orderId, lotOptions, onClose, onSaved }: { orderId: number; lotOptions: LotOption[]; onClose: () => void; onSaved: () => void }) {
  const [v, setV] = useState({ lot: 'ORDER:', markNo: '', defect: '', raisedDate: today() });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setV((s) => ({ ...s, [k]: e.target.value }));
  return (
    <Modal title="Raise NCR" onClose={onClose}>
      <form
        className="flex flex-col gap-3"
        onSubmit={async (e) => {
          e.preventDefault();
          const [lotType, lotId] = v.lot.split(':');
          setBusy(true);
          const r = await raiseNcrAction(orderId, { lotType, lotId, markNo: v.markNo, defect: v.defect, raisedDate: v.raisedDate });
          setBusy(false);
          if (!r.success) return setError(r.error);
          onSaved();
        }}
      >
        <div>
          <label className={labelCls} htmlFor="rn-lot">Lot</label>
          <select id="rn-lot" className={fieldCls} value={v.lot} onChange={set('lot')}>
            <option value="ORDER:">Whole order</option>
            {lotOptions.map((l) => (
              <option key={`${l.lotType}:${l.id}`} value={`${l.lotType}:${l.id}`}>{LOT_TYPE_LABEL[l.lotType]} – {l.label}</option>
            ))}
          </select>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={labelCls} htmlFor="rn-mark">Mark no. (optional)</label>
            <input id="rn-mark" className={fieldCls} maxLength={100} value={v.markNo} onChange={set('markNo')} />
          </div>
          <div>
            <label className={labelCls} htmlFor="rn-date">Date</label>
            <input id="rn-date" type="date" required className={fieldCls} value={v.raisedDate} onChange={set('raisedDate')} />
          </div>
        </div>
        <div>
          <label className={labelCls} htmlFor="rn-defect">Defect</label>
          <textarea id="rn-defect" required rows={3} className={fieldCls} maxLength={2000} value={v.defect} onChange={set('defect')} />
        </div>
        <FormError error={error} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Raise NCR'}</Button>
        </div>
      </form>
    </Modal>
  );
}
