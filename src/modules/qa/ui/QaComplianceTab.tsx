'use client';

import { isAdminRole } from '@/lib/auth/session';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { FilePlus2, Printer, Lock, Unlock } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { FormError, Modal, fieldCls, labelCls } from '@/components/Modal';
import { addQaRecordAction, getOrderComplianceAction, voidQaRecordAction } from '@/app/actions/qa';
import { can } from '@/lib/auth/permissions';
import { LOT_TYPE_LABEL, QA_FORMS, STAGES, STAGE_FORM_NO, columnsFor, coatingMean, formDef, instrumentUsable, type QaFormKey, type QaLotType } from '@/lib/qa/forms';
import type { OrderComplianceView } from '../server/service';
import { ToBeArrangedList } from './ToBeArrangedList';
import { NcrRegister } from './NcrRegister';
import { DossierLinks, FabReleasesPanel, SamplingTable } from './QaPhase2Panels';
import { QapParamsPanel } from './QapParamsPanel';
import { OutsideCutPanel } from './OutsideCutPanel';
import { postUpload } from '@/lib/factory/uploadFile';
import { FilePickButtons } from '@/modules/factory/ui/FilePickButtons';

const today = () => new Date().toISOString().slice(0, 10);
type Row = Record<string, string>;

/** Puja 10-12-2026 ("TC not added"): one checked file per request (PDF / photo, 20 MB), the plain reason on failure. */
export async function uploadQaFile(file: File): Promise<{ key: string; name: string }> {
  return postUpload('/api/qa/upload', file);
}

/**
 * Order page "QA records" tab = the order's compliance view (Puja 01-12-2026): the lot-wise list of
 * TO BE ARRANGED items, the two blocking hold points (4.1, 7.1), the inspection / test records
 * (F-formats) with print, and blank formats to fill by hand.
 */
export function QaComplianceTab({ orderId, role }: { orderId: number; role: string }) {
  const canEdit = can(role, 'qa.edit');
  const [view, setView] = useState<OrderComplianceView | null>(null);
  const [error, setError] = useState('');
  const [adding, setAdding] = useState<{ form: QaFormKey; lotType?: QaLotType; lotId?: number } | null>(null);

  const load = useCallback(async () => {
    const r = await getOrderComplianceAction(orderId);
    if (!r.success) return setError(r.error);
    setView(r.data);
  }, [orderId]);
  useEffect(() => {
    void load();
  }, [load]);

  if (!view) return <p className="p-4 text-sm text-slate-500">{error || 'Loading QA records...'}</p>;

  const quickForm = (closesWith: string): QaFormKey | null => (closesWith === 'INSTRUMENT' || closesWith === 'NCR' || closesWith === 'QAP_LINE' ? null : (closesWith as QaFormKey));

  return (
    <div className="space-y-4">
      <FormError error={error} />
      {!view.hasQap && (
        <p className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-2 text-xs text-slate-600">
          This order has no QAP yet: only the NABL / mill TC flags of its steel lots are shown. Generate the QAP (QAP tab) to track all records.
        </p>
      )}
      <ToBeArrangedList
        groups={view.groups}
        title="To be arranged (compliance view)"
        note="Production is not blocked: material moves on with the flag showing. The inspection call / offer cannot be raised for a lot that still has an open item. Upload the record below to close it."
      />
      {canEdit && view.groups.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {view.groups.flatMap((g) =>
            g.flags
              .filter((f) => quickForm(f.closesWith))
              .map((f) => (
                <button
                  key={`${g.key}-${f.code}`}
                  type="button"
                  className="rounded-lg border border-amber-300 bg-white px-2 py-1 text-xs font-semibold text-amber-900 hover:bg-amber-50"
                  onClick={() => setAdding({ form: quickForm(f.closesWith)!, lotType: g.lotType, lotId: g.lotId ?? undefined })}
                >
                  Close: {f.label.replace(' TO BE ARRANGED', '')} · {g.lotLabel.slice(0, 40)}
                </button>
              )),
          )}
          {view.groups.some((g) => g.flags.some((f) => f.closesWith === 'INSTRUMENT')) && (
            <a href="/quality/lab" className="rounded-lg border border-amber-300 bg-white px-2 py-1 text-xs font-semibold text-amber-900 hover:bg-amber-50">
              Open the F-09 calibration register
            </a>
          )}
        </div>
      )}

      {view.hasQap && (
        <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm">
          <p className="text-xs font-bold text-slate-500">Hold points that block (only these two)</p>
          {view.holds.map((h) => (
            <div key={h.sl} className="mt-1 flex items-center gap-2">
              {h.releasedDate ? <Unlock className="h-4 w-4 text-emerald-600" /> : <Lock className="h-4 w-4 text-rose-600" />}
              <b>{h.sl}</b> {h.sl === '4.1' ? 'Release for galvanizing – blocks the galvanising OUT challan' : 'Dispatch clearance (DCC) – blocks dispatch / invoice'}
              <span className={h.releasedDate ? 'text-emerald-700' : 'font-semibold text-rose-700'}>{h.releasedDate ? `released ${h.releasedDate}` : h.sl === '4.1' ? 'not released for the whole order – release per fab lot below, or on the QAP tab' : 'not released (record it on the QAP tab)'}</span>
            </div>
          ))}
        </div>
      )}

      {view.hasQap && <QapParamsPanel orderId={orderId} role={role} instruments={view.instruments} onChanged={() => void load()} />}
      <FabReleasesPanel orderId={orderId} view={view} role={role} onChanged={() => void load()} />
      {/* Outside-cut receipt check next to the 4.1 release (backlog 3.10, Puja 08-12-2026). */}
      <OutsideCutPanel orderId={orderId} role={role} onChanged={() => void load()} />
      <NcrRegister key={view.ncrs.map((n) => `${n.id}:${n.status}`).join(',')} orderId={orderId} role={role} lotOptions={view.lotOptions} onChanged={() => void load()} />
      <SamplingTable view={view} />
      <DossierLinks view={view} />

      <div className="rounded-xl border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-3">
          <p className="text-sm font-bold text-slate-700">Inspection and test records</p>
          {canEdit && (
            <Button type="button" size="sm" onClick={() => setAdding({ form: 'RM_INCOMING' })}>
              <FilePlus2 className="mr-1 h-4 w-4" /> Add record
            </Button>
          )}
        </div>
        <div className="overflow-x-auto">
          <table className="mt-2 min-w-full text-sm">
            <thead className="text-left text-xs text-slate-500">
              <tr>
                {['Date', 'Format', 'Lot', 'Mark', 'Report no.', 'Result', 'File', 'By', ''].map((h) => (
                  <th key={h} className="px-4 py-2">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {view.records.length === 0 && (
                <tr>
                  <td colSpan={9} className="px-4 py-3 text-xs text-slate-500">No records yet.</td>
                </tr>
              )}
              {view.records.map((r) => (
                <tr key={r.id} className="border-t border-slate-100 align-top">
                  <td className="px-4 py-2 text-xs">{r.recordDate}</td>
                  <td className="px-4 py-2 text-xs"><b>{r.formNo}</b> {r.formTitle}{r.stage ? ` – ${STAGES.find((s) => s.key === r.stage)?.label ?? r.stage}` : ''}<div className="text-slate-400">QAP {r.qapSl}</div></td>
                  <td className="px-4 py-2 text-xs">{r.lotTypeLabel}<br />{r.lotLabel}</td>
                  <td className="px-4 py-2 text-xs">{r.markNo ?? '–'}</td>
                  <td className="px-4 py-2 text-xs">{r.reportNo ?? '–'}</td>
                  <td className={`px-4 py-2 text-xs font-bold ${r.result === 'FAIL' ? 'text-rose-700' : 'text-emerald-700'}`}>{r.result ?? '–'}</td>
                  <td className="px-4 py-2 text-xs">{r.fileKey ? <a className="text-blue-700 hover:underline" href={`/api/qa/file?key=${encodeURIComponent(r.fileKey)}`} target="_blank" rel="noreferrer">{r.fileName ?? 'file'}</a> : '–'}</td>
                  <td className="px-4 py-2 text-xs">{r.createdByName ?? '–'}</td>
                  <td className="whitespace-nowrap px-4 py-2 text-xs">
                    <a className="mr-2 text-blue-700 hover:underline" href={`/qa-form/${r.id}`} target="_blank" rel="noreferrer">Print</a>
                    {canEdit && (
                      <button
                        type="button"
                        className="text-rose-700 hover:underline"
                        onClick={async () => {
                          const why = window.prompt('Void this record? Give the reason (the record is kept, its flag reopens).');
                          if (!why) return;
                          const res = await voidQaRecordAction(r.id, why);
                          if (!res.success) return setError(res.error);
                          await load();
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
      </div>

      <div className="rounded-xl border border-slate-200 bg-white px-4 py-3">
        <p className="flex items-center gap-2 text-sm font-bold text-slate-700"><Printer className="h-4 w-4" /> Blank formats for this order (print and fill by hand, then upload)</p>
        <div className="mt-2 flex flex-wrap gap-2 text-xs">
          {QA_FORMS.filter((f) => f.key !== 'STAGE' && f.key !== 'MILL_TC' && f.key !== 'NABL_REPORT').map((f) => (
            <a key={f.key} className="rounded border border-slate-200 px-2 py-1 text-blue-700 hover:bg-slate-50" href={`/qa-form/blank?form=${f.key}&order=${orderId}`} target="_blank" rel="noreferrer">
              {f.formNo} {f.title}
            </a>
          ))}
          {STAGES.map((s) => (
            <a key={s.key} className="rounded border border-slate-200 px-2 py-1 text-blue-700 hover:bg-slate-50" href={`/qa-form/blank?form=STAGE&stage=${s.key}&order=${orderId}`} target="_blank" rel="noreferrer">
              {STAGE_FORM_NO[s.key]} {s.label}
            </a>
          ))}
          <a className="rounded border border-slate-200 px-2 py-1 text-blue-700 hover:bg-slate-50" href="/qa-form/f09" target="_blank" rel="noreferrer">F-09 Calibration register</a>
        </div>
      </div>

      {adding && (
        <AddRecordModal
          orderId={orderId}
          view={view}
          isAdmin={isAdminRole(role)}
          initial={adding}
          onClose={() => setAdding(null)}
          onSaved={async () => {
            setAdding(null);
            await load();
          }}
        />
      )}
    </div>
  );
}

function AddRecordModal({
  orderId,
  view,
  isAdmin,
  initial,
  onClose,
  onSaved,
}: {
  orderId: number;
  view: OrderComplianceView;
  isAdmin: boolean;
  initial: { form: QaFormKey; lotType?: QaLotType; lotId?: number };
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [formKey, setFormKey] = useState<QaFormKey>(initial.form);
  const form = formDef(formKey)!;
  const [lotType, setLotType] = useState<QaLotType>(initial.lotType && form.lotTypes.includes(initial.lotType) ? initial.lotType : form.lotTypes[0]);
  const [lotId, setLotId] = useState<string>(initial.lotId ? String(initial.lotId) : '');
  const [stage, setStage] = useState<string>('CUTTING');
  const [v, setV] = useState({ recordDate: today(), reportNo: '', markNo: '', remarks: '', result: '' });
  const [override, setOverride] = useState('');
  const [overrideOn, setOverrideOn] = useState(false);
  const [header, setHeader] = useState<Row>({});
  const [rows, setRows] = useState<Row[]>([{}, {}, {}]);
  const [file, setFile] = useState<{ key: string; name: string } | null>(null);
  const [fileErr, setFileErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const cols = useMemo(() => columnsFor(form, stage), [form, stage]);
  const lots = view.lotOptions.filter((l) => l.lotType === lotType);

  const changeForm = (k: QaFormKey) => {
    const f = formDef(k)!;
    setFormKey(k);
    if (!f.lotTypes.includes(lotType)) {
      setLotType(f.lotTypes[0]);
      setLotId('');
    }
    setHeader({});
    setRows([{}, {}, {}]);
  };

  const save = async () => {
    setBusy(true);
    setError('');
    const r = await addQaRecordAction(orderId, { form: formKey, lotType, lotId, stage, ...v, header, rows, fileKey: file?.key ?? '', fileName: file?.name ?? '', instrumentOverride: overrideOn ? override : '' });
    setBusy(false);
    if (!r.success) return setError(r.error);
    if (r.data.ncrNos.length) window.alert(`Reading(s) outside the acceptance limit: ${r.data.ncrNos.join(', ')} raised (NCR register below).`);
    await onSaved();
  };

  return (
    <Modal title="Add inspection / test record" onClose={onClose} wide>
      <div className="space-y-3">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <label>
            <span className={labelCls}>Format</span>
            <select className={fieldCls} value={formKey} onChange={(e) => changeForm(e.target.value as QaFormKey)}>
              {QA_FORMS.map((f) => (
                <option key={f.key} value={f.key}>{f.formNo} · {f.title}</option>
              ))}
            </select>
          </label>
          <label>
            <span className={labelCls}>Against</span>
            <select className={fieldCls} value={lotType} onChange={(e) => { setLotType(e.target.value as QaLotType); setLotId(''); }}>
              {form.lotTypes.map((t) => (
                <option key={t} value={t}>{LOT_TYPE_LABEL[t]}</option>
              ))}
            </select>
          </label>
          {lotType !== 'ORDER' && (
            <label>
              <span className={labelCls}>Lot</span>
              <select className={fieldCls} value={lotId} onChange={(e) => setLotId(e.target.value)}>
                <option value="">– pick –</option>
                {lots.map((l) => (
                  <option key={l.id} value={l.id}>{l.label}</option>
                ))}
              </select>
              {!lots.length && <span className="text-xs text-rose-700">No {LOT_TYPE_LABEL[lotType].toLowerCase()} on this order yet.</span>}
            </label>
          )}
          {form.key === 'STAGE' && (
            <label>
              <span className={labelCls}>Stage</span>
              <select className={fieldCls} value={stage} onChange={(e) => { setStage(e.target.value); setRows([{}, {}, {}]); }}>
                {STAGES.map((s) => (
                  <option key={s.key} value={s.key}>{s.label} (QAP {s.qapSl})</option>
                ))}
              </select>
            </label>
          )}
          <label>
            <span className={labelCls}>Date</span>
            <input type="date" className={fieldCls} value={v.recordDate} onChange={(e) => setV({ ...v, recordDate: e.target.value })} />
          </label>
          <label>
            <span className={labelCls}>Report / record no.</span>
            <input className={fieldCls} maxLength={100} value={v.reportNo} onChange={(e) => setV({ ...v, reportNo: e.target.value })} />
          </label>
          <label>
            <span className={labelCls}>Mark no. (blank = whole lot)</span>
            <input className={fieldCls} maxLength={100} value={v.markNo} onChange={(e) => setV({ ...v, markNo: e.target.value })} />
          </label>
        </div>

        {form.header.length > 0 && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {form.header.map((h) =>
              h.instrument ? (
                <label key={h.key}>
                  <span className={labelCls}>{h.label}</span>
                  <select className={fieldCls} value={header[h.key] ?? ''} onChange={(e) => setHeader({ ...header, [h.key]: e.target.value })}>
                    <option value="">– none –</option>
                    {view.instruments.map((i) => {
                      const ok = instrumentUsable(i, v.recordDate);
                      return (
                        <option key={i.instrumentNo} value={i.instrumentNo} disabled={!ok && !overrideOn}>
                          {i.instrumentNo} · {i.name}{i.dueDate ? ` · due ${i.dueDate}` : ' · no due date'}{ok ? '' : ' – NOT IN CALIBRATION'}
                        </option>
                      );
                    })}
                  </select>
                  {!view.instruments.length && <span className="text-xs text-rose-700">F-09 register is empty – add the instruments first.</span>}
                  {view.instruments.some((i) => !instrumentUsable(i, v.recordDate)) && (
                    <span className="text-xs text-amber-800">
                      Instruments marked NOT IN CALIBRATION cannot be picked until calibrated and approved – <a href="/quality/lab" className="font-semibold text-blue-700 underline">Instruments &amp; calibration →</a>
                    </span>
                  )}
                </label>
              ) : (
                <label key={h.key}>
                  <span className={labelCls}>{h.label}{h.unit ? ` (${h.unit})` : ''}</span>
                  <input className={fieldCls} maxLength={200} value={header[h.key] ?? ''} onChange={(e) => setHeader({ ...header, [h.key]: e.target.value })} />
                </label>
              ),
            )}
            {isAdmin && form.header.some((h) => h.instrument) && (
              <label className="sm:col-span-3">
                <span className={labelCls}>
                  <input type="checkbox" className="mr-1" checked={overrideOn} onChange={(e) => setOverrideOn(e.target.checked)} />
                  Admin override: allow an instrument out of calibration (logged)
                </span>
                {overrideOn && <input className={fieldCls} maxLength={500} placeholder="Reason (5+ characters)" value={override} onChange={(e) => setOverride(e.target.value)} />}
              </label>
            )}
          </div>
        )}

        {cols.length > 0 && (
          <div className="overflow-x-auto">
            <table className="min-w-full text-xs">
              <thead>
                <tr className="text-left text-slate-500">
                  {cols.map((c) => <th key={c.key} className="px-1 py-1">{c.label}{c.unit ? ` (${c.unit})` : ''}</th>)}
                  {form.key === 'GALVANIZING' && <th className="px-1 py-1">Mean</th>}
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={i}>
                    {cols.map((c) => (
                      <td key={c.key} className="px-1 py-0.5">
                        <input
                          className="w-full min-w-[70px] rounded border border-slate-200 px-1.5 py-1"
                          inputMode={c.type === 'number' ? 'decimal' : undefined}
                          value={r[c.key] ?? ''}
                          onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, [c.key]: e.target.value } : x)))}
                        />
                      </td>
                    ))}
                    {form.key === 'GALVANIZING' && <td className="px-1 font-semibold">{coatingMean(r) ?? ''}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
            <button type="button" className="mt-1 text-xs text-blue-700 hover:underline" onClick={() => setRows([...rows, {}])}>+ row</button>
          </div>
        )}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
            <span className={labelCls}>File {form.fileRequired ? '(required)' : '(optional: signed / scanned format)'} – PDF / photo up to 20 MB</span>
            {/* Puja 10-12-2026 ("TC not added"): camera or phone files (mill TC / NABL report as PDF), error shown here. */}
            <FilePickButtons
              size="xs"
              busy={busy ? 'Uploading…' : ''}
              onError={setFileErr}
              onFiles={async (fs) => {
                const f = fs[0];
                if (!f) return;
                setBusy(true);
                setFileErr('');
                try {
                  setFile(await uploadQaFile(f));
                } catch (err) {
                  setFileErr(err instanceof Error ? err.message : 'Upload failed');
                }
                setBusy(false);
              }}
            />
            {file && <span className="ml-1 text-[11px] text-emerald-700">✓ {file.name}</span>}
            {fileErr && <p role="alert" className="mt-1 rounded bg-rose-50 px-2 py-1 text-[11px] font-semibold text-rose-800">{fileErr}</p>}
          </div>
          <label>
            <span className={labelCls}>Result</span>
            <select className={fieldCls} value={v.result} onChange={(e) => setV({ ...v, result: e.target.value })}>
              <option value="">From the readings</option>
              <option value="PASS">Pass</option>
              <option value="FAIL">Fail</option>
            </select>
          </label>
          <label>
            <span className={labelCls}>Remarks</span>
            <input className={fieldCls} maxLength={2000} value={v.remarks} onChange={(e) => setV({ ...v, remarks: e.target.value })} />
          </label>
        </div>
        <FormError error={error} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="button" disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : 'Save record'}</Button>
        </div>
      </div>
    </Modal>
  );
}
