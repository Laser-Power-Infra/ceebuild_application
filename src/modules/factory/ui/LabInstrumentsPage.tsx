'use client';

import { isAdminRole } from '@/lib/auth/session';
import { useCallback, useState } from 'react';
import { errOf, okOr, useLoadEffect } from '@/lib/ui/initial';
import { Plus, Printer } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { FormError, Modal, fieldCls, labelCls } from '@/components/Modal';
import { can } from '@/lib/auth/permissions';
import { type instrumentNeedsAction, instrumentTypesAction, labInstrumentsAction, saveLabInstrumentAction, saveLabInstrumentsBulkAction } from '@/app/actions/factory';
import { instrumentTags } from '@/lib/factory/instruments';
import type { LabInstrumentView } from '../server/lab';
import { InstrumentNeedsCard } from './InstrumentNeedsCard';
import { StatusPill, TemplateHeader, TemplateTable } from '@/components/ui/templateF';
import { screenOf } from '@/lib/ui/factoryScreens';
import type { Tone } from '@/lib/ui/templateF';

const SCREEN = screenOf('QA-01');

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
 * Lab & Instruments master (spec 7B; template QA-01 /quality/lab) = the F-09 calibration register extended: Ceebuild Sl. No., make, maker
 * serial, type-specific specs, certificate values checked against the specs, due trigger with lead time, and
 * Puja's approval for a new instrument.
 */
export function LabInstrumentsPage({
  role,
  initialTile = null,
  backHref = null,
  approvalsHref = null,
  labOwner = null,
  initial,
}: {
  role: string;
  initialTile?: string | null;
  backHref?: string | null;
  /** Approval requests page when this login can open it (Puja approves new instruments / calibrations). */
  approvalsHref?: string | null;
  /** Who marks the instruments / chemicals available or not (exec_settings LAB_OWNER_NAME). */
  labOwner?: string | null;
  initial?: { rows: Awaited<ReturnType<typeof labInstrumentsAction>>; types: Awaited<ReturnType<typeof instrumentTypesAction>>; needs: Awaited<ReturnType<typeof instrumentNeedsAction>> };
}) {
  const canEdit = can(role, 'qa.edit');
  const [rows, setRows] = useState<LabInstrumentView[]>(okOr(initial?.rows, []));
  const [types, setTypes] = useState<Types>(okOr(initial?.types, []));
  const [error, setError] = useState(errOf(initial?.rows));
  const [edit, setEdit] = useState<Form | null>(null);
  const [cert, setCert] = useState<{ key: string; name: string } | null>(null);
  const [certNote, setCertNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [bulk, setBulk] = useState<BulkRow[] | null>(null);
  const [bulkReason, setBulkReason] = useState('');
  const [bulkResult, setBulkResult] = useState<{ row: number; instrumentNo: string; ok: boolean; status: string }[] | null>(null);

  const load = useCallback(async () => {
    const [r, t] = await Promise.all([labInstrumentsAction(), instrumentTypesAction()]);
    if (!r.success) return setError(r.error);
    setRows(r.data);
    if (t.success) setTypes(t.data);
  }, []);
  useLoadEffect(load, initial);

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
    setNote(
      r.data.approvalStatus === 'PENDING'
        ? 'Sent to Puja for approval – the instrument is not in use until approved (Approval Requests).'
        : r.data.approvalStatus === 'CALIBRATION_PENDING'
          ? 'New calibration sent to Puja – the old calibration stays on the instrument until she approves.'
          : '',
    );
    setEdit(null);
    await load();
  };

  const saveBulk = async () => {
    if (!bulk) return;
    setBusy(true);
    setError('');
    const r = await saveLabInstrumentsBulkAction({ rows: bulk, reason: bulkReason });
    setBusy(false);
    if (!r.success) return setError(r.error);
    setBulkResult(r.data.results);
    // Keep only the rows that failed, so they can be corrected and sent again.
    const failed = new Set(r.data.results.filter((x) => !x.ok).map((x) => x.row));
    setBulk(failed.size ? bulk.filter((_, i) => failed.has(i + 1)) : null);
    await load();
  };

  const type = edit ? types.find((t) => t.code === edit.instrumentType) : undefined;
  const set = (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setEdit((f) => (f ? { ...f, [k]: e.target.value } : f));

  return (
    <div className="space-y-4 p-4">
      <TemplateHeader
        screen={SCREEN.id}
        title={SCREEN.title}
        help={SCREEN.help}
        sub={<>Instrument master + calibration (F-09). Certificate values are validated against the type specs; the due alert comes &quot;lead days&quot; before the due date; an expired instrument cannot be selected in any test; a new instrument waits for Puja&apos;s approval.</>}
      >
        <a href="/qa-form/f09" target="_blank" rel="noreferrer" className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-300 bg-white px-2 text-xs font-semibold text-slate-700 hover:bg-slate-50">
          <Printer className="h-4 w-4" /> Print F-09
        </a>
        <a href="/factory/lot-test-manual" className="inline-flex h-8 items-center rounded-lg border border-slate-300 bg-white px-2 text-xs font-semibold text-slate-700 hover:bg-slate-50">
          Lot test manual (EN / HI / BN)
        </a>
        <a href="/factory/lab" className="inline-flex h-8 items-center rounded-lg border border-slate-300 bg-white px-2 text-xs font-semibold text-slate-700 hover:bg-slate-50">
          Lab basics checklist
        </a>
        {canEdit && (
          <Button type="button" size="sm" onClick={() => open()}>
            <Plus className="mr-1 h-4 w-4" /> Add instrument (Puja approves)
          </Button>
        )}
        {canEdit && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              setError('');
              setBulkResult(null);
              setBulk(Array.from({ length: 5 }, () => ({ ...EMPTY_BULK })));
            }}
          >
            <Plus className="mr-1 h-4 w-4" /> Add several (table)
          </Button>
        )}
      </TemplateHeader>
      {backHref && (
        <a
          href={backHref}
          onClick={(e) => {
            if (window.history.length > 1) {
              e.preventDefault();
              window.history.back();
            }
          }}
          className="inline-block text-xs font-semibold text-blue-700 hover:underline"
        >
          ← Back
        </a>
      )}
      {bulkResult && !bulk && (
        <p className="rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-900">
          {bulkResult.filter((x) => x.ok).length} instrument(s) saved: {bulkResult.filter((x) => x.ok).map((x) => `${x.instrumentNo} (${x.status})`).join(', ')}.
        </p>
      )}
      {note && <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">{note}</p>}
      <FormError error={error && !edit ? error : ''} />
      {/* Fix 22: required instruments from the QA check lines + post-galvanising tests, marked by the lab owner (exec_settings LAB_OWNER_NAME). */}
      {labOwner && <p className="text-xs text-slate-700">Lab owner: <b>{labOwner}</b> – marks each instrument / chemical available or not available.</p>}
      <InstrumentNeedsCard initial={initial?.needs} canEdit={canEdit} isAdmin={isAdminRole(role)} instruments={rows} onChanged={() => void load()} />
      <TemplateTable
        exportName="lab-instruments"
        searchPlaceholder="Search Sl. No., instrument, make, serial"
        empty="No instruments yet."
        rootLabel="All instruments"
        initialTile={initialTile}
        tiles={[
          { key: 'ACTIVE', label: 'Active (approved, in use)', tone: 'ok' },
          { key: 'DUE', label: 'Calibration due / overdue', tone: 'due' },
          { key: 'OK', label: 'Calibrated', tone: 'ok' },
          { key: 'DUE_SOON', label: 'Due – arrange calibration', tone: 'due' },
          { key: 'EXPIRED', label: 'Expired / certificate to be arranged', tone: 'blocked' },
          { key: 'PENDING', label: 'Awaiting Puja (new / calibration)', tone: 'info' },
          { key: 'CERT_BAD', label: 'Certificate not matching spec', tone: 'blocked' },
        ]}
        columns={[
          { key: 'sl', label: 'Ceebuild Sl. No.' },
          { key: 'name', label: 'Instrument' },
          { key: 'type', label: 'Type' },
          { key: 'make', label: 'Make' },
          { key: 'serial', label: 'Maker serial', filter: false },
          { key: 'range', label: 'Range/least count', filter: false },
          { key: 'cal', label: 'Last calibrated' },
          { key: 'due', label: 'Next due' },
          { key: 'cert', label: 'Certificate (validated vs spec)' },
          { key: 'status', label: 'Status' },
        ]}
        rows={rows.map((r) => {
          const status =
            r.approvalStatus !== 'APPROVED'
              ? r.approvalStatus === 'PENDING'
                ? 'Awaiting Puja'
                : 'Rejected'
              : !r.active
                ? 'Not in use'
                : `${TRIGGER[r.trigger.state][0]}${r.calibrationPending ? ` · new calibration (due ${r.calibrationPending.dueDate ?? '–'}) awaiting Puja` : ''}`;
          const tone: Tone = r.approvalStatus === 'PENDING' ? 'info' : r.approvalStatus !== 'APPROVED' ? 'blocked' : !r.active ? 'neutral' : r.trigger.state === 'OK' ? 'ok' : r.trigger.state === 'DUE_SOON' ? 'due' : 'blocked';
          const tags: string[] = instrumentTags({ active: r.active, approvalStatus: r.approvalStatus, triggerState: r.trigger.state, calibrationPending: !!r.calibrationPending, certCheck: r.certCheck });
          return {
            id: r.id,
            tags,
            tone: tone === 'blocked' ? 'blocked' : undefined,
            values: {
              sl: r.ceebuildSlNo ?? '',
              name: `${r.name} (${r.instrumentNo})`,
              type: r.typeLabel ?? '',
              make: r.make ?? '',
              serial: r.makerSerial ?? '',
              range: [r.rangeText, r.leastCount].filter(Boolean).join(' · '),
              cal: r.calibrationDate ?? '',
              due: r.dueDate ?? '',
              cert: r.certCheck ? (CERT[r.certCheck]?.[0] ?? r.certCheck) : r.certKey ? 'on file' : '',
              status,
            },
            cells: {
              sl: <b>{r.ceebuildSlNo ?? '–'}</b>,
              due: (
                <>
                  {r.dueDate ?? '–'}
                  {r.trigger.alertFrom ? <div className="text-[10px] text-slate-500">alert from {r.trigger.alertFrom}</div> : null}
                </>
              ),
              cert: (
                <>
                  {r.certKey ? <a className="text-blue-700 hover:underline" href={`/api/qa/file?key=${encodeURIComponent(r.certKey)}`} target="_blank" rel="noreferrer">{r.certName ?? 'certificate'}</a> : '–'}
                  {r.certCheck && <div className={`text-[10px] ${CERT[r.certCheck]?.[1] ?? ''}`} title={r.certCheckNotes ?? ''}>{CERT[r.certCheck]?.[0] ?? r.certCheck}</div>}
                </>
              ),
              status: (
                <>
                  <StatusPill status={status} tone={tone} />
                  {(r.approvalStatus === 'PENDING' || r.calibrationPending) && <div className="text-[10px] text-slate-600">Not usable until Puja approves{approvalsHref ? <> – <a href={approvalsHref} className="text-blue-700 underline">Approval requests →</a></> : ''}</div>}
                </>
              ),
            },
            action: canEdit ? (
              <span className="flex gap-2">
                <button type="button" className="text-blue-700 hover:underline" onClick={() => open(r)}>Edit</button>
                <button type="button" className="text-blue-700 hover:underline" title="Upload the new calibration certificate – it is read and fills the dates; a new calibration goes to Puja" onClick={() => open(r)}>{r.certKey ? "New certificate" : "Upload certificate"}</button>
              </span>
            ) : undefined,
          };
        })}
      />
      <p className="text-[11px] text-slate-500">The calibrated instrument list prints in every test report (QA formats, QC prints).</p>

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
                  // OCR (Puja 17-12-2026): the certificate is read once and pre-fills the empty fields; check and save.
                  setCertNote('Reading the certificate …');
                  const p = await readCert(j.key);
                  setCertNote(p.note);
                  if (p.fill) setEdit((cur) => (cur ? applyCertFill(cur, p.fill!) : cur));
                }}
              />
              {cert && <span className="text-[11px] text-emerald-700">✓ {cert.name}</span>}
              {certNote && <span className="block text-[11px] text-slate-600">{certNote}</span>}
            </label>
            <label className="sm:col-span-2"><span className={labelCls}>Remarks</span><input className={fieldCls} maxLength={1000} value={edit.remarks} onChange={set('remarks')} /></label>
            {!isAdminRole(role) && <label className="sm:col-span-3"><span className={labelCls}>{edit.id ? 'Note for Puja (a new calibration date / certificate goes to her approval)' : 'Why is it needed? (for Puja)'}</span><input className={fieldCls} maxLength={500} value={edit.reason} onChange={set('reason')} /></label>}
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={edit.active} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} /> In use</label>
          </div>
          <div className="mt-3"><FormError error={error} /></div>
          <div className="mt-3 flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setEdit(null)}>Cancel</Button>
            <Button type="button" disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : !edit.id && !isAdminRole(role) ? 'Send for approval' : 'Save'}</Button>
          </div>
        </Modal>
      )}
      {bulk && (
        <Modal title="Add several instruments (Puja approves each)" onClose={() => setBulk(null)} wide>
          <p className="mb-2 text-xs text-slate-600">One row per instrument. Blank rows are skipped. Due date blank = calibration date + the type&apos;s interval. Attach the calibration certificate on each row: an instrument without a certificate keeps the F-09 flag open.</p>
          <div className="overflow-x-auto">
            <table className="min-w-full text-xs">
              <thead className="text-left text-slate-500">
                <tr>
                  {['Instrument', 'ID / serial no.', 'Type', 'Make', 'Range', 'Least count', 'Calibrated on', 'Due date', 'Lab (NABL)', 'Certificate', ''].map((h, k) => <th key={k} className="px-1 py-1">{h}</th>)}
                </tr>
              </thead>
              <tbody>
                {bulk.map((b, n) => {
                  const setB = (k: keyof BulkRow, v: string) => setBulk((rows) => (rows ? rows.map((x, j) => (j === n ? { ...x, [k]: v } : x)) : rows));
                  const fail = bulkResult?.find((x) => !x.ok && x.instrumentNo === b.instrumentNo.trim());
                  return (
                    <tr key={n} className={fail ? 'bg-rose-50' : ''}>
                      {(['name', 'instrumentNo'] as const).map((k) => <td key={k} className="px-1"><input className="w-32 rounded border border-slate-200 px-1 py-0.5" value={b[k]} onChange={(e) => setB(k, e.target.value)} /></td>)}
                      <td className="px-1">
                        <select className="w-28 rounded border border-slate-200 px-1 py-0.5" value={b.instrumentType} onChange={(e) => setB('instrumentType', e.target.value)}>
                          <option value="">–</option>
                          {types.map((t) => <option key={t.code} value={t.code}>{t.label}</option>)}
                        </select>
                      </td>
                      {(['make', 'rangeText', 'leastCount'] as const).map((k) => <td key={k} className="px-1"><input className="w-24 rounded border border-slate-200 px-1 py-0.5" value={b[k]} onChange={(e) => setB(k, e.target.value)} /></td>)}
                      {(['calibrationDate', 'dueDate'] as const).map((k) => <td key={k} className="px-1"><input type="date" className="rounded border border-slate-200 px-1 py-0.5" value={b[k]} onChange={(e) => setB(k, e.target.value)} /></td>)}
                      <td className="px-1"><input className="w-28 rounded border border-slate-200 px-1 py-0.5" value={b.agency} onChange={(e) => setB('agency', e.target.value)} /></td>
                      <td className="px-1">
                        <input
                          type="file"
                          accept="application/pdf,image/*"
                          className="w-40 text-[10px]"
                          onChange={async (e) => {
                            const f = e.target.files?.[0];
                            if (!f) return;
                            setBusy(true);
                            const up = await uploadCert(f);
                            setBusy(false);
                            if ('error' in up) return setError(up.error);
                            setBulk((rows) => (rows ? rows.map((x, j) => (j === n ? { ...x, certKey: up.key, certName: up.name } : x)) : rows));
                            const p = await readCert(up.key);
                            if (p.fill) {
                              const fill = p.fill;
                              setBulk((rows) => (rows ? rows.map((x, j) => (j === n ? applyCertFill(x, fill) : x)) : rows));
                            }
                          }}
                        />
                        {b.certName && <div className="text-[10px] text-emerald-700">✓ {b.certName}</div>}
                      </td>
                      <td className="px-1 text-[10px] text-rose-700">{fail?.status ?? ''}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Button type="button" size="sm" variant="outline" onClick={() => setBulk((rows) => [...(rows ?? []), { ...EMPTY_BULK }])}>+ Row</Button>
            {!isAdminRole(role) && <input className={`${fieldCls} max-w-md`} placeholder="Why are they needed? (for Puja)" maxLength={500} value={bulkReason} onChange={(e) => setBulkReason(e.target.value)} />}
          </div>
          <div className="mt-3"><FormError error={error} /></div>
          <div className="mt-3 flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setBulk(null)}>Cancel</Button>
            <Button type="button" disabled={busy} onClick={() => void saveBulk()}>{busy ? 'Saving…' : isAdminRole(role) ? 'Save all' : 'Send all for approval'}</Button>
          </div>
        </Modal>
      )}
    </div>
  );
}

type BulkRow = { name: string; instrumentNo: string; instrumentType: string; make: string; rangeText: string; leastCount: string; calibrationDate: string; dueDate: string; agency: string; certKey: string; certName: string };
const EMPTY_BULK: BulkRow = { name: '', instrumentNo: '', instrumentType: '', make: '', rangeText: '', leastCount: '', calibrationDate: '', dueDate: '', agency: '', certKey: '', certName: '' };

/** OCR of an uploaded calibration certificate (one cached AI read): the fields it found, and a line for the user. */
async function readCert(key: string): Promise<{ fill: Record<string, string> | null; note: string }> {
  const res = await fetch('/api/qa/cert-read', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key }) }).catch(() => null);
  const j = (res ? await res.json().catch(() => null) : null) as { prefill?: Record<string, string>; note?: string | null } | null;
  if (!j || j.note || !j.prefill || !Object.keys(j.prefill).length) return { fill: null, note: j?.note ?? 'Could not read the certificate – enter the values.' };
  return { fill: j.prefill, note: `Read from the certificate – check before saving${j.prefill.certNote ? ` (${j.prefill.certNote})` : ''}.` };
}

/**
 * Put the read values in: the certificate's own dates and lab always (a new certificate replaces the old calibration),
 * the other fields only where empty (what the user typed stays); the certificate no. / result go to the remarks.
 */
function applyCertFill<T extends Record<string, unknown>>(f: T, fill: Record<string, string>): T {
  const out: Record<string, unknown> = { ...f };
  for (const [k, v] of Object.entries(fill)) {
    if (k === 'certNote') continue;
    const own = k === 'calibrationDate' || k === 'dueDate' || k === 'agency';
    if (k in out && (own || !String(out[k] ?? '').trim())) out[k] = v;
  }
  if (fill.certNote && 'remarks' in out && !String(out.remarks ?? '').includes(fill.certNote)) out.remarks = [String(out.remarks ?? '').trim(), fill.certNote].filter(Boolean).join(' · ').slice(0, 1000);
  return out as T;
}

/** Certificate upload to S3 (qa-records/…) through the QA upload route. */
async function uploadCert(f: File): Promise<{ key: string; name: string } | { error: string }> {
  const fd = new FormData();
  fd.append('file', f);
  const res = await fetch('/api/qa/upload', { method: 'POST', body: fd });
  const j = (await res.json().catch(() => ({}))) as { key?: string; name?: string; error?: string };
  if (!res.ok || !j.key) return { error: j.error ?? 'Upload failed' };
  return { key: j.key, name: j.name ?? f.name };
}
