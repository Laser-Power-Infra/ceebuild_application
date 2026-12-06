'use client';

import { isAdminRole } from '@/lib/auth/session';
import { useCallback, useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { FormError, Modal, fieldCls, labelCls } from '@/components/Modal';
import { listCheckLinesAction, saveCheckLineAction } from '@/app/actions/qa';
import { QA_FORMS, STAGES, columnsFor, formDef } from '@/lib/qa/forms';
import { SAMPLING_LABEL, type SamplingRule } from '@/lib/qa/limits';
import type { CheckLineView } from '../server/phase2';

type Form = Record<'code' | 'label' | 'qapSl' | 'form' | 'stage' | 'readingKeys' | 'refKey' | 'minValue' | 'maxValue' | 'tolMinus' | 'tolPlus' | 'unit' | 'sampling' | 'sampleN' | 'sampleM' | 'sortOrder' | 'remarks', string> & {
  id?: number;
  tolPct: boolean;
  active: boolean;
};
const EMPTY: Form = { code: '', label: '', qapSl: '', form: 'STAGE', stage: 'CUTTING', readingKeys: '', refKey: '', minValue: '', maxValue: '', tolMinus: '', tolPlus: '', unit: 'mm', sampling: 'NONE', sampleN: '', sampleM: '', sortOrder: '0', remarks: '', tolPct: false, active: true };
const s = (v: number | string | null | undefined) => (v === null || v === undefined ? '' : String(v));

function limitText(l: CheckLineView) {
  const parts: string[] = [];
  if (l.minValue !== null) parts.push(`min ${l.minValue}`);
  if (l.maxValue !== null) parts.push(`max ${l.maxValue}`);
  if (l.tolMinus !== null || l.tolPlus !== null) {
    const p = l.tolPct ? '%' : '';
    parts.push(`required ${l.tolMinus !== null ? `−${l.tolMinus}${p}` : '(no lower)'} / ${l.tolPlus !== null ? `+${l.tolPlus}${p}` : '(no upper)'}${l.refKey ? ` [${l.refKey}]` : ' [req / act]'}`);
  }
  return `${parts.join(' · ') || '–'}${l.unit ? ` ${l.unit}` : ''}`;
}

function samplingText(l: CheckLineView) {
  if (l.sampling === 'N_PER_M') return `${l.sampleN ?? 1} per ${l.sampleM ?? 1} pcs`;
  if (l.sampling === 'PER_LOT') return `${l.sampleN ?? 1} per lot`;
  if (l.sampling === 'PER_HEAT') return `${l.sampleN ?? 1} per heat`;
  return SAMPLING_LABEL[l.sampling];
}

/** QA check lines: acceptance limit + sampling rule per reading (editable master, Admin). */
export function CheckLinesPage({ role }: { role: string }) {
  const isAdmin = isAdminRole(role);
  const [rows, setRows] = useState<CheckLineView[]>([]);
  const [error, setError] = useState('');
  const [edit, setEdit] = useState<Form | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const r = await listCheckLinesAction();
    if (!r.success) return setError(r.error);
    setRows(r.data);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const open = (l?: CheckLineView) => {
    setError('');
    setEdit(
      l
        ? { id: l.id, code: l.code, label: l.label, qapSl: s(l.qapSl), form: l.form, stage: s(l.stage), readingKeys: l.readingKeys.join(','), refKey: s(l.refKey), minValue: s(l.minValue), maxValue: s(l.maxValue), tolMinus: s(l.tolMinus), tolPlus: s(l.tolPlus), unit: s(l.unit), sampling: l.sampling, sampleN: s(l.sampleN), sampleM: s(l.sampleM), sortOrder: s(l.sortOrder), remarks: s(l.remarks), tolPct: l.tolPct, active: l.active }
        : { ...EMPTY },
    );
  };
  const save = async () => {
    if (!edit) return;
    setBusy(true);
    const r = await saveCheckLineAction(edit);
    setBusy(false);
    if (!r.success) return setError(r.error);
    setEdit(null);
    await load();
  };
  const set = (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setEdit((f) => (f ? { ...f, [k]: e.target.value } : f));
  const fdef = edit ? formDef(edit.form) : undefined;
  const cols = fdef ? columnsFor(fdef, edit?.stage || null) : [];

  return (
    <div className="space-y-4 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-bold text-slate-900">QA check lines – acceptance limits and sampling</h1>
          <p className="text-xs text-slate-500">
            Every reading of a QA record is checked against its line: outside the limit = automatic NCR (F-10), which blocks the lot&apos;s inspection call until closed. Sampling rule = required readings per lot; a shortfall shows as TO BE ARRANGED. Defaults are provisional until the Rev 3 spec (165 parameters) is loaded.
          </p>
        </div>
        {isAdmin && (
          <Button type="button" size="sm" onClick={() => open()}>
            <Plus className="mr-1 h-4 w-4" /> Add check line
          </Button>
        )}
      </div>
      <FormError error={error && !edit ? error : ''} />
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="min-w-full text-xs">
          <thead className="text-left text-slate-500">
            <tr>{['Code', 'Check', 'QAP', 'Format / stage', 'Reading', 'Limit', 'Sampling', 'Active', ''].map((h) => <th key={h} className="px-3 py-2">{h}</th>)}</tr>
          </thead>
          <tbody>
            {rows.map((l) => (
              <tr key={l.id} className={`border-t border-slate-100 align-top ${l.active ? '' : 'text-slate-400'}`}>
                <td className="px-3 py-2 font-semibold">{l.code}</td>
                <td className="px-3 py-2">{l.label}{l.remarks ? <div className="text-slate-400">{l.remarks}</div> : null}</td>
                <td className="px-3 py-2">{l.qapSl ?? '–'}</td>
                <td className="px-3 py-2">{formDef(l.form)?.formNo ?? l.form} {formDef(l.form)?.title ?? ''}{l.stage ? ` – ${STAGES.find((x) => x.key === l.stage)?.label ?? l.stage}` : ''}</td>
                <td className="px-3 py-2">{l.readingKeys.join(', ')}</td>
                <td className="px-3 py-2">{limitText(l)}</td>
                <td className="px-3 py-2">{samplingText(l)}</td>
                <td className="px-3 py-2">{l.active ? 'Yes' : 'No'}</td>
                <td className="px-3 py-2">{isAdmin && <button type="button" className="font-semibold text-blue-700 hover:underline" onClick={() => open(l)}>Edit</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {edit && (
        <Modal title={edit.id ? `Edit ${edit.code}` : 'Add check line'} onClose={() => setEdit(null)}>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={labelCls} htmlFor="cl-code">Code</label>
              <input id="cl-code" className={fieldCls} value={edit.code} onChange={set('code')} />
            </div>
            <div>
              <label className={labelCls} htmlFor="cl-sl">QAP sl.</label>
              <input id="cl-sl" className={fieldCls} value={edit.qapSl} onChange={set('qapSl')} />
            </div>
            <div className="col-span-2">
              <label className={labelCls} htmlFor="cl-label">Check</label>
              <input id="cl-label" className={fieldCls} value={edit.label} onChange={set('label')} />
            </div>
            <div>
              <label className={labelCls} htmlFor="cl-form">Format</label>
              <select id="cl-form" className={fieldCls} value={edit.form} onChange={set('form')}>
                {QA_FORMS.map((f) => <option key={f.key} value={f.key}>{f.formNo} {f.title}</option>)}
              </select>
            </div>
            <div>
              <label className={labelCls} htmlFor="cl-stage">Stage (F-02 / F-03 / F-04)</label>
              <select id="cl-stage" className={fieldCls} value={edit.stage} onChange={set('stage')} disabled={edit.form !== 'STAGE'}>
                <option value="">–</option>
                {STAGES.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}
              </select>
            </div>
            <div className="col-span-2">
              <label className={labelCls} htmlFor="cl-keys">Reading column(s), comma-separated (MEAN = coating mean)</label>
              <input id="cl-keys" className={fieldCls} value={edit.readingKeys} onChange={set('readingKeys')} />
              <p className="mt-1 text-[11px] text-slate-500">Columns: {cols.map((c) => c.key).join(', ') || '–'}{fdef?.header.length ? ` · header: ${fdef.header.map((h) => `header.${h.key}`).join(', ')}` : ''}</p>
            </div>
            <div className="col-span-2">
              <label className={labelCls} htmlFor="cl-ref">Required value from (column / header.key; blank = &quot;req / act&quot; text)</label>
              <input id="cl-ref" className={fieldCls} value={edit.refKey} onChange={set('refKey')} />
            </div>
            <div>
              <label className={labelCls} htmlFor="cl-min">Absolute min</label>
              <input id="cl-min" className={fieldCls} inputMode="decimal" value={edit.minValue} onChange={set('minValue')} />
            </div>
            <div>
              <label className={labelCls} htmlFor="cl-max">Absolute max</label>
              <input id="cl-max" className={fieldCls} inputMode="decimal" value={edit.maxValue} onChange={set('maxValue')} />
            </div>
            <div>
              <label className={labelCls} htmlFor="cl-tm">Tolerance − (blank = no lower)</label>
              <input id="cl-tm" className={fieldCls} inputMode="decimal" value={edit.tolMinus} onChange={set('tolMinus')} />
            </div>
            <div>
              <label className={labelCls} htmlFor="cl-tp">Tolerance + (blank = no upper)</label>
              <input id="cl-tp" className={fieldCls} inputMode="decimal" value={edit.tolPlus} onChange={set('tolPlus')} />
            </div>
            <label className="flex items-center gap-2 text-xs">
              <input type="checkbox" checked={edit.tolPct} onChange={(e) => setEdit((f) => (f ? { ...f, tolPct: e.target.checked } : f))} /> Tolerance in % of required
            </label>
            <div>
              <label className={labelCls} htmlFor="cl-unit">Unit</label>
              <input id="cl-unit" className={fieldCls} value={edit.unit} onChange={set('unit')} />
            </div>
            <div>
              <label className={labelCls} htmlFor="cl-samp">Sampling</label>
              <select id="cl-samp" className={fieldCls} value={edit.sampling} onChange={set('sampling')}>
                {(Object.keys(SAMPLING_LABEL) as SamplingRule[]).map((k) => <option key={k} value={k}>{SAMPLING_LABEL[k]}</option>)}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className={labelCls} htmlFor="cl-n">n</label>
                <input id="cl-n" className={fieldCls} inputMode="numeric" value={edit.sampleN} onChange={set('sampleN')} />
              </div>
              <div>
                <label className={labelCls} htmlFor="cl-m">m (pcs)</label>
                <input id="cl-m" className={fieldCls} inputMode="numeric" value={edit.sampleM} onChange={set('sampleM')} />
              </div>
            </div>
            <div>
              <label className={labelCls} htmlFor="cl-sort">Sort</label>
              <input id="cl-sort" className={fieldCls} inputMode="numeric" value={edit.sortOrder} onChange={set('sortOrder')} />
            </div>
            <label className="flex items-center gap-2 text-xs">
              <input type="checkbox" checked={edit.active} onChange={(e) => setEdit((f) => (f ? { ...f, active: e.target.checked } : f))} /> Active
            </label>
            <div className="col-span-2">
              <label className={labelCls} htmlFor="cl-rem">Remarks</label>
              <input id="cl-rem" className={fieldCls} value={edit.remarks} onChange={set('remarks')} />
            </div>
          </div>
          <FormError error={error} />
          <div className="mt-3 flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setEdit(null)}>Cancel</Button>
            <Button type="button" disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : 'Save'}</Button>
          </div>
        </Modal>
      )}
    </div>
  );
}
