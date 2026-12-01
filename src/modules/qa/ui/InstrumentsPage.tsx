'use client';

import { useCallback, useEffect, useState } from 'react';
import { Plus, Printer } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { FormError, Modal, fieldCls, labelCls } from '@/components/Modal';
import { listInstrumentsAction, saveInstrumentAction } from '@/app/actions/qa';
import { can } from '@/lib/auth/permissions';
import type { InstrumentView } from '../server/service';

const STATUS: Record<string, [string, string]> = {
  OK: ['Calibrated', 'bg-emerald-100 text-emerald-700'],
  DUE_SOON: ['Due within 30 days', 'bg-amber-100 text-amber-800'],
  OVERDUE: ['CALIBRATION OVERDUE – TO BE ARRANGED', 'bg-rose-100 text-rose-700'],
  NO_CERT: ['CERTIFICATE TO BE ARRANGED', 'bg-rose-100 text-rose-700'],
  INACTIVE: ['Not in use', 'bg-slate-100 text-slate-500'],
};

type Form = { id?: number; name: string; instrumentNo: string; rangeText: string; leastCount: string; calibrationDate: string; dueDate: string; agency: string; location: string; remarks: string; active: boolean };
const EMPTY: Form = { name: '', instrumentNo: '', rangeText: '', leastCount: '', calibrationDate: '', dueDate: '', agency: '', location: '', remarks: '', active: true };

/** F-09 instrument calibration register (Satya's request, Puja 01-12-2026). Overdue = flagged, not blocked. */
export function InstrumentsPage({ role }: { role: string }) {
  const canEdit = can(role, 'qa.edit');
  const [rows, setRows] = useState<InstrumentView[]>([]);
  const [error, setError] = useState('');
  const [edit, setEdit] = useState<Form | null>(null);
  const [cert, setCert] = useState<{ key: string; name: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const r = await listInstrumentsAction();
    if (!r.success) return setError(r.error);
    setRows(r.data);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const open = (r?: InstrumentView) => {
    setError('');
    setCert(null);
    setEdit(
      r
        ? { id: r.id, name: r.name, instrumentNo: r.instrumentNo, rangeText: r.rangeText ?? '', leastCount: r.leastCount ?? '', calibrationDate: r.calibrationDate ?? '', dueDate: r.dueDate ?? '', agency: r.agency ?? '', location: r.location ?? '', remarks: r.remarks ?? '', active: r.active }
        : { ...EMPTY },
    );
  };

  const save = async () => {
    if (!edit) return;
    setBusy(true);
    const r = await saveInstrumentAction({ ...edit, certKey: cert?.key ?? '', certName: cert?.name ?? '' });
    setBusy(false);
    if (!r.success) return setError(r.error);
    setEdit(null);
    await load();
  };

  const set = (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement>) => setEdit((f) => (f ? { ...f, [k]: e.target.value } : f));

  return (
    <div className="space-y-4 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-bold text-slate-900">Instrument calibration register (F-09)</h1>
          <p className="text-xs text-slate-500">Measuring tapes, weld / fillet gauges, coating thickness gauge, verniers… An instrument past its due date or without a certificate is flagged &quot;TO BE ARRANGED&quot; on every order with a QAP.</p>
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
      <FormError error={error && !edit ? error : ''} />
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="min-w-full text-sm">
          <thead className="text-left text-xs text-slate-500">
            <tr>
              {['Instrument', 'ID no.', 'Range', 'Least count', 'Calibrated', 'Due', 'Agency', 'Certificate', 'Status', ''].map((h) => (
                <th key={h} className="px-3 py-2">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={10} className="px-3 py-3 text-xs text-slate-500">No instruments yet. Add them from the factory&apos;s existing list.</td>
              </tr>
            )}
            {rows.map((r) => (
              <tr key={r.id} className="border-t border-slate-100">
                <td className="px-3 py-2">{r.name}</td>
                <td className="px-3 py-2 font-semibold">{r.instrumentNo}</td>
                <td className="px-3 py-2 text-xs">{r.rangeText ?? '–'}</td>
                <td className="px-3 py-2 text-xs">{r.leastCount ?? '–'}</td>
                <td className="px-3 py-2 text-xs">{r.calibrationDate ?? '–'}</td>
                <td className="px-3 py-2 text-xs">{r.dueDate ?? '–'}</td>
                <td className="px-3 py-2 text-xs">{r.agency ?? '–'}</td>
                <td className="px-3 py-2 text-xs">{r.certKey ? <a className="text-blue-700 hover:underline" href={`/api/qa/file?key=${encodeURIComponent(r.certKey)}`} target="_blank" rel="noreferrer">{r.certName ?? 'certificate'}</a> : '–'}</td>
                <td className="px-3 py-2"><span className={`rounded px-1.5 py-0.5 text-[11px] font-bold ${STATUS[r.status][1]}`}>{STATUS[r.status][0]}</span></td>
                <td className="px-3 py-2 text-xs">{canEdit && <button type="button" className="text-blue-700 hover:underline" onClick={() => open(r)}>Edit</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {edit && (
        <Modal title={edit.id ? 'Edit instrument' : 'Add instrument'} onClose={() => setEdit(null)} wide>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {(
              [
                ['name', 'Instrument'],
                ['instrumentNo', 'ID no.'],
                ['rangeText', 'Range'],
                ['leastCount', 'Least count'],
                ['agency', 'Calibration agency'],
                ['location', 'Location / user'],
              ] as [keyof Form, string][]
            ).map(([k, l]) => (
              <label key={k}>
                <span className={labelCls}>{l}</span>
                <input className={fieldCls} maxLength={200} value={String(edit[k] ?? '')} onChange={set(k)} />
              </label>
            ))}
            <label>
              <span className={labelCls}>Calibration date</span>
              <input type="date" className={fieldCls} value={edit.calibrationDate} onChange={set('calibrationDate')} />
            </label>
            <label>
              <span className={labelCls}>Due date</span>
              <input type="date" className={fieldCls} value={edit.dueDate} onChange={set('dueDate')} />
            </label>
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
            <label className="sm:col-span-2">
              <span className={labelCls}>Remarks</span>
              <input className={fieldCls} maxLength={1000} value={edit.remarks} onChange={set('remarks')} />
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={edit.active} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} /> In use
            </label>
          </div>
          <div className="mt-3"><FormError error={error} /></div>
          <div className="mt-3 flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setEdit(null)}>Cancel</Button>
            <Button type="button" disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : 'Save'}</Button>
          </div>
        </Modal>
      )}
    </div>
  );
}
