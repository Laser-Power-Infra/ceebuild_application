'use client';

import { useCallback, useEffect, useState } from 'react';
import { Plus, Printer } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { FormError, Modal, fieldCls, labelCls } from '@/components/Modal';
import { can } from '@/lib/auth/permissions';
import { instrumentTypesAction, labInstrumentsAction, saveLabInstrumentAction } from '@/app/actions/factory';
import type { LabInstrumentView } from '../server/lab';

type Types = Extract<Awaited<ReturnType<typeof instrumentTypesAction>>, { success: true }>['data'];
type Form = {
  id?: number;
  ceebuildSlNo: string;
  name: string;
  instrumentNo: string;
  instrumentType: string;
  make: string;
  makerSerial: string;
  rangeText: string;
  leastCount: string;
  calibrationDate: string;
  dueDate: string;
  leadDays: string;
  agency: string;
  location: string;
  remarks: string;
  reason: string;
  active: boolean;
  specs: Record<string, string>;
  certValues: Record<string, string>;
};
const EMPTY: Form = { ceebuildSlNo: '', name: '', instrumentNo: '', instrumentType: '', make: '', makerSerial: '', rangeText: '', leastCount: '', calibrationDate: '', dueDate: '', leadDays: '', agency: '', location: '', remarks: '', reason: '', active: true, specs: {}, certValues: {} };

const TRIGGER: Record<string, [string, string]> = {
  OK: ['Calibrated', 'bg-emerald-100 text-emerald-700'],
  DUE_SOON: ['Due – arrange calibration', 'bg-amber-100 text-amber-800'],
  OVERDUE: ['CALIBRATION OVERDUE – TO BE ARRANGED', 'bg-rose-100 text-rose-700'],
  NO_DATE: ['CERTIFICATE TO BE ARRANGED', 'bg-rose-100 text-rose-700'],
};
const CERT: Record<string, [string, string]> = {
  OK: ['Certificate matches specs', 'text-emerald-700'],
  MISMATCH: ['Certificate does NOT meet specs', 'text-rose-700 font-bold'],
  INCOMPLETE: ['Certificate values incomplete', 'text-amber-700'],
};

/**
 * Lab & Instruments master (spec 7B) = the F-09 calibration register extended: Ceebuild Sl. No., make, maker
 * serial, type-specific specs, certificate values checked against the specs, due trigger with lead time, and
 * Puja's approval for a new instrument.
 */
export function LabInstrumentsPage({ role }: { role: string }) {
  const canEdit = can(role, 'qa.edit');
  const [rows, setRows] = useState<LabInstrumentView[]>([]);
  const [types, setTypes] = useState<Types>([]);
  const [error, setError] = useState('');
  const [edit, setEdit] = useState<Form | null>(null);
  const [cert, setCert] = useState<{ key: string; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');

  const load = useCallback(async () => {
    const [r, t] = await Promise.all([labInstrumentsAction(), instrumentTypesAction()]);
    if (!r.success) return setError(r.error);
    setRows(r.data);
    if (t.success) setTypes(t.data);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const open = (r?: LabInstrumentView) => {
    setError('');
    setCert(null);
    setEdit(
      r
        ? {
            id: r.id,
            ceebuildSlNo: r.ceebuildSlNo ?? '',
            name: r.name,
            instrumentNo: r.instrumentNo,
            instrumentType: r.instrumentType ?? '',
            make: r.make ?? '',
            makerSerial: r.makerSerial ?? '',
            rangeText: r.rangeText ?? '',
            leastCount: r.leastCount ?? '',
            calibrationDate: r.calibrationDate ?? '',
            dueDate: r.dueDate ?? '',
            leadDays: r.leadDays?.toString() ?? '',
            agency: r.agency ?? '',
            location: r.location ?? '',
            remarks: r.remarks ?? '',
            reason: '',
            active: r.active,
            specs: r.specs,
            certValues: r.certValues,
          }
        : { ...EMPTY },
    );
  };

  const save = async () => {
    if (!edit) return;
    setBusy(true);
    const r = await saveLabInstrumentAction({ ...edit, certKey: cert?.key ?? '', certName: cert?.name ?? '' });
    setBusy(false);
    if (!r.success) return setError(r.error);
    setNote(r.data.approvalStatus === 'PENDING' ? 'Sent to Puja for approval – the instrument is not in use until approved (Approval Requests).' : '');
    setEdit(null);
    await load();
  };

  const type = edit ? types.find((t) => t.code === edit.instrumentType) : undefined;
  const set = (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setEdit((f) => (f ? { ...f, [k]: e.target.value } : f));

  return (
    <div className="space-y-4 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-bold text-slate-900">Lab &amp; Instruments – calibration register (F-09)</h1>
          <p className="text-xs text-slate-500">Each instrument carries its Ceebuild Sl. No. and type specs. The calibration certificate values are checked against the specs. The alert comes &quot;lead days&quot; before the due date (Factory Settings, or per instrument). A new instrument added by Production waits for Puja&apos;s approval.</p>
        </div>
        <div className="flex gap-2">
          <a href="/qa-form/f09" target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50">
            <Printer className="h-4 w-4" /> Print F-09
          </a>
          {canEdit && (
            <Button type="button" size="sm" onClick={() => open()}>
              <Plus className="mr-1 h-4 w-4" /> Add instrument
            </Button>
          )}
        </div>
      </div>
      {note && <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">{note}</p>}
      <FormError error={error && !edit ? error : ''} />
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="min-w-full text-xs">
          <thead className="text-left text-slate-500">
            <tr>{['Sl. No.', 'Instrument', 'ID no.', 'Type', 'Make / serial', 'Range · LC', 'Calibrated', 'Due', 'Certificate', 'Status', ''].map((h) => <th key={h} className="px-2 py-2">{h}</th>)}</tr>
          </thead>
          <tbody>
            {rows.length === 0 && <tr><td colSpan={11} className="px-2 py-3 text-slate-500">No instruments yet.</td></tr>}
            {rows.map((r) => (
              <tr key={r.id} className={`border-t border-slate-100 ${r.active ? '' : 'text-slate-400'}`}>
                <td className="px-2 py-1 font-semibold">{r.ceebuildSlNo ?? '–'}</td>
                <td className="px-2 py-1">{r.name}</td>
                <td className="px-2 py-1 font-semibold">{r.instrumentNo}</td>
                <td className="px-2 py-1">{r.typeLabel ?? '–'}</td>
                <td className="px-2 py-1">{[r.make, r.makerSerial].filter(Boolean).join(' / ') || '–'}</td>
                <td className="px-2 py-1">{[r.rangeText, r.leastCount].filter(Boolean).join(' · ') || '–'}</td>
                <td className="px-2 py-1">{r.calibrationDate ?? '–'}</td>
                <td className="px-2 py-1">{r.dueDate ?? '–'}{r.trigger.alertFrom ? <div className="text-[10px] text-slate-500">alert from {r.trigger.alertFrom}</div> : null}</td>
                <td className="px-2 py-1">
                  {r.certKey ? <a className="text-blue-700 hover:underline" href={`/api/qa/file?key=${encodeURIComponent(r.certKey)}`} target="_blank" rel="noreferrer">{r.certName ?? 'certificate'}</a> : '–'}
                  {r.certCheck && <div className={`text-[10px] ${CERT[r.certCheck]?.[1] ?? ''}`} title={r.certCheckNotes ?? ''}>{CERT[r.certCheck]?.[0] ?? r.certCheck}</div>}
                </td>
                <td className="px-2 py-1">
                  {r.approvalStatus !== 'APPROVED' ? (
                    <span className={`rounded px-1.5 py-0.5 font-bold ${r.approvalStatus === 'PENDING' ? 'bg-amber-100 text-amber-800' : 'bg-rose-100 text-rose-700'}`}>{r.approvalStatus === 'PENDING' ? 'Awaiting Puja' : 'Rejected'}</span>
                  ) : !r.active ? (
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 font-bold text-slate-500">Not in use</span>
                  ) : (
                    <span className={`rounded px-1.5 py-0.5 font-bold ${TRIGGER[r.trigger.state][1]}`}>{TRIGGER[r.trigger.state][0]}</span>
                  )}
                </td>
                <td className="px-2 py-1">{canEdit && <button type="button" className="text-blue-700 hover:underline" onClick={() => open(r)}>Edit</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {edit && (
        <Modal title={edit.id ? 'Edit instrument' : 'Add instrument'} onClose={() => setEdit(null)} wide>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            {(
              [
                ['ceebuildSlNo', 'Ceebuild Sl. No.'],
                ['name', 'Instrument'],
                ['instrumentNo', 'ID no.'],
                ['make', 'Make'],
                ['makerSerial', 'Maker serial no.'],
                ['agency', 'Calibration agency (NABL)'],
                ['rangeText', 'Range (text)'],
                ['leastCount', 'Least count (text)'],
                ['location', 'Location / user'],
              ] as [keyof Form, string][]
            ).map(([k, l]) => (
              <label key={k}>
                <span className={labelCls}>{l}</span>
                <input className={fieldCls} maxLength={200} value={String(edit[k] ?? '')} onChange={set(k)} />
              </label>
            ))}
            <label>
              <span className={labelCls}>Type</span>
              <select className={fieldCls} value={edit.instrumentType} onChange={set('instrumentType')}>
                <option value="">–</option>
                {types.map((t) => <option key={t.code} value={t.code}>{t.label}</option>)}
              </select>
            </label>
            <label><span className={labelCls}>Calibration date</span><input type="date" className={fieldCls} value={edit.calibrationDate} onChange={set('calibrationDate')} /></label>
            <label><span className={labelCls}>Due date {type ? `(blank = +${type.intervalMonths} months)` : ''}</span><input type="date" className={fieldCls} value={edit.dueDate} onChange={set('dueDate')} /></label>
            <label><span className={labelCls}>Alert lead days (blank = Factory Settings)</span><input inputMode="numeric" className={fieldCls} value={edit.leadDays} onChange={set('leadDays')} /></label>
          </div>

          {type && type.specFields.length > 0 && (
            <div className="mt-3 rounded-lg border border-slate-200 p-2">
              <div className="mb-1 text-xs font-bold text-slate-700">{type.label}: required specs vs calibration certificate</div>
              <table className="min-w-full text-xs">
                <thead className="text-left text-slate-500"><tr><th className="px-1">Spec</th><th className="px-1">Required</th><th className="px-1">On certificate</th><th className="px-1">Rule</th></tr></thead>
                <tbody>
                  {type.specFields.map((f) => (
                    <tr key={f.key}>
                      <td className="px-1">{f.label}{f.unit ? ` (${f.unit})` : ''}</td>
                      <td className="px-1"><input className="w-28 rounded border border-slate-200 px-1 py-0.5" value={edit.specs[f.key] ?? ''} onChange={(e) => setEdit({ ...edit, specs: { ...edit.specs, [f.key]: e.target.value } })} /></td>
                      <td className="px-1"><input className="w-28 rounded border border-slate-200 px-1 py-0.5" value={edit.certValues[f.key] ?? ''} onChange={(e) => setEdit({ ...edit, certValues: { ...edit.certValues, [f.key]: e.target.value } })} /></td>
                      <td className="px-1 text-slate-500">{f.rule === 'MIN' ? 'cert ≥ required' : f.rule === 'MAX' ? 'cert ≤ required' : 'same'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
            <label>
              <span className={labelCls}>Calibration certificate</span>
              <input
                type="file"
                accept="application/pdf,image/*"
                className="text-xs"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  setBusy(true);
                  const fd = new FormData();
                  fd.append('file', f);
                  const res = await fetch('/api/qa/upload', { method: 'POST', body: fd });
                  const j = (await res.json().catch(() => ({}))) as { key?: string; name?: string; error?: string };
                  setBusy(false);
                  if (!res.ok || !j.key) return setError(j.error ?? 'Upload failed');
                  setCert({ key: j.key, name: j.name ?? f.name });
                }}
              />
              {cert && <span className="text-[11px] text-emerald-700">✓ {cert.name}</span>}
            </label>
            <label className="sm:col-span-2"><span className={labelCls}>Remarks</span><input className={fieldCls} maxLength={1000} value={edit.remarks} onChange={set('remarks')} /></label>
            {!edit.id && role !== 'Admin' && <label className="sm:col-span-3"><span className={labelCls}>Why is it needed? (for Puja)</span><input className={fieldCls} maxLength={500} value={edit.reason} onChange={set('reason')} /></label>}
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={edit.active} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} /> In use</label>
          </div>
          <div className="mt-3"><FormError error={error} /></div>
          <div className="mt-3 flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setEdit(null)}>Cancel</Button>
            <Button type="button" disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : !edit.id && role !== 'Admin' ? 'Send for approval' : 'Save'}</Button>
          </div>
        </Modal>
      )}
    </div>
  );
}
