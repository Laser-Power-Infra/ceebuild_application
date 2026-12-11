'use client';

import { isAdminRole } from '@/lib/auth/session';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, ClipboardCheck, Printer } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { FormError, Modal, fieldCls, labelCls } from '@/components/Modal';
import {
  addQapInspectionAction,
  attachQapInspectionFileAction,
  getOrderQapParamsAction,
  loadOrderQapParamsAction,
  saveQapParamAction,
  voidQapInspectionAction,
} from '@/app/actions/qa';
import { can } from '@/lib/auth/permissions';
import { LOT_TYPE_LABEL, instrumentUsable, type QaLotType } from '@/lib/qa/forms';
import { RULE_SUFFIX, SAMPLING_BASIS_LABEL, isRuleOnly, limitLabel, lotTypesFor, optionsOf, type QapParamDef, type SamplingBasis } from '@/lib/qa/qapParams';
import type { OrderParamsView } from '@/modules/qap/server/params';
import { postUpload } from '@/lib/factory/uploadFile';

export type Line = OrderParamsView['lines'][number];
export type Instrument = { instrumentNo: string; name: string; dueDate: string | null; active: boolean };
const today = () => new Date().toISOString().slice(0, 10);

/** Puja 10-12-2026: one checked file per request (PDF / photo, 20 MB), the plain reason on failure. */
const upload = (file: File) => postUpload('/api/qa/upload', file);

/**
 * QAP parameters (Puja 01-12-2026): every QAP line of the order's parameter set with its sampling
 * counter (done / required per lot), the entry form of the line at its scope (limits checked on
 * save, out of limit = NCR F-10), the records, and the F-01..F-10 prints (filled and blank).
 */
export function QapParamsPanel({ orderId, role, instruments, onChanged }: { orderId: number; role: string; instruments: Instrument[]; onChanged: () => void }) {
  const canEdit = can(role, 'qa.edit');
  const [view, setView] = useState<OrderParamsView | null>(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [recording, setRecording] = useState<Line | null>(null);
  const [editing, setEditing] = useState<QapParamDef | null>(null);
  const [pick, setPick] = useState('');

  const load = useCallback(async () => {
    const r = await getOrderQapParamsAction(orderId);
    if (!r.success) return setError(r.error);
    setView(r.data);
  }, [orderId]);
  useEffect(() => {
    void load();
  }, [load]);

  const counters = useMemo(() => {
    const m = new Map<string, { done: number; required: number; failed: number; lots: number }>();
    for (const c of view?.counters ?? []) {
      const x = m.get(c.sl) ?? { done: 0, required: 0, failed: 0, lots: 0 };
      x.done += Math.min(c.done, c.required);
      x.required += c.required;
      x.failed += c.failed;
      x.lots++;
      m.set(c.sl, x);
    }
    return m;
  }, [view]);

  if (!view) return <p className="text-sm text-slate-500">{error || 'Loading QAP parameters...'}</p>;

  const loadSet = async (replace = false) => {
    setError('');
    const r = await loadOrderQapParamsAction(orderId, pick || null, replace);
    if (!r.success) return setError(r.error);
    if (!r.data.setId) return setError('No master QAP template found.');
    await load();
    onChanged();
  };

  if (!view.set)
    return (
      <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm">
        <p className="font-bold text-slate-700">QAP parameters</p>
        <FormError error={error} />
        <p className="mt-1 text-xs text-slate-600">This order has no parameter set yet (new QAPs get one automatically). Copy the nearest approved template: its lines and parameters carry over and can be edited for this order.</p>
        {canEdit && (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <select className={`${fieldCls} max-w-md`} value={pick} onChange={(e) => setPick(e.target.value)}>
              <option value="">Nearest template (automatic)</option>
              {view.masters.map((m) => (
                <option key={m.id} value={m.id}>{m.qapNo} Rev {m.rev} · {m.productFamily} · {m.lines} lines</option>
              ))}
            </select>
            <Button type="button" size="sm" onClick={() => void loadSet()}>Load parameters</Button>
          </div>
        )}
      </div>
    );

  const stages = [...new Set(view.lines.map((l) => `${l.stageNo}|${l.stageTitle}`))];
  const lotEvents = (sl: string) => view.events.filter((e) => e.sl === sl);
  const fmtHref = (code: string, blank: boolean) => `/qc-print?kind=fmt&code=${code}&order=${orderId}${blank ? '&blank=1' : ''}`;

  return (
    <div className="rounded-xl border border-slate-200 bg-white">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-3">
        <div>
          <p className="text-sm font-bold text-slate-700">QAP parameters – {view.set.qapNo} Rev {view.set.rev}</p>
          <p className="text-xs text-slate-500">{view.lines.length} lines · {view.lines.reduce((a, l) => a + l.params.length, 0)} parameters · record each check against its lot; limits are checked on save (out of limit = NCR).</p>
        </div>
        <a className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-xs font-semibold text-blue-700 hover:bg-slate-50" href={`/api/orders/${orderId}/qap/pdf?params=1`} target="_blank" rel="noreferrer">
          <Printer className="h-3.5 w-3.5" /> Internal QAP + Annexure B
        </a>
      </div>
      <FormError error={error} />
      <div className="flex flex-wrap gap-1 px-4 pt-2 text-xs">
        {view.formats.map((f) => (
          <span key={f.code} className="inline-flex overflow-hidden rounded border border-slate-200">
            <a className="px-2 py-1 text-blue-700 hover:bg-slate-50" href={fmtHref(f.code, false)} target="_blank" rel="noreferrer" title={`${f.title} (${f.clauses})`}>{f.code}</a>
            <a className="border-l border-slate-200 px-1.5 py-1 text-slate-500 hover:bg-slate-50" href={fmtHref(f.code, true)} target="_blank" rel="noreferrer" title="Blank format for the shop floor">blank</a>
          </span>
        ))}
      </div>
      <div className="overflow-x-auto">
        <table className="mt-2 min-w-full text-sm">
          <thead className="text-left text-xs text-slate-500">
            <tr>
              {['Sl.', 'Component / characteristic', 'Quantum', 'Format', 'Against', 'Done / required', ''].map((h) => (
                <th key={h} className="px-3 py-2">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {stages.map((s) => {
              const [no, title] = s.split('|');
              return [
                <tr key={`st-${no}`} className="bg-slate-50">
                  <td colSpan={7} className="px-3 py-1 text-xs font-bold text-slate-600">Stage {no} – {title}</td>
                </tr>,
                ...view.lines
                  .filter((l) => String(l.stageNo) === no)
                  .flatMap((l) => {
                    const c = counters.get(l.sl);
                    const n = lotEvents(l.sl).filter((e) => !e.voided).length;
                    const isOpen = !!open[l.sl];
                    const rows = [
                      <tr key={l.sl} className={`border-t border-slate-100 ${l.cRole === 'H' ? 'bg-amber-50' : ''}`}>
                        <td className="px-3 py-2 font-semibold">
                          <button type="button" className="inline-flex items-center" onClick={() => setOpen({ ...open, [l.sl]: !isOpen })}>
                            {isOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />} {l.sl}
                          </button>
                        </td>
                        <td className="px-3 py-2 text-xs">
                          <b>{l.component}</b>
                          <div className="text-slate-500">{l.characteristic} · {l.cls} · C: {l.cRole}</div>
                        </td>
                        <td className="px-3 py-2 text-xs">{l.quantumText}<div className="text-slate-400">{SAMPLING_BASIS_LABEL[l.samplingBasis as SamplingBasis] ?? l.samplingBasis}</div></td>
                        <td className="px-3 py-2 text-xs">{l.formatCode ?? l.recordText}</td>
                        <td className="px-3 py-2 text-xs">{LOT_TYPE_LABEL[l.lotType as QaLotType] ?? l.lotType}</td>
                        <td className="px-3 py-2 text-xs">
                          {c ? (
                            <span className={c.done < c.required ? 'font-semibold text-amber-700' : 'text-emerald-700'}>
                              {c.done} / {c.required} ({c.lots} lot{c.lots === 1 ? '' : 's'}){c.failed ? <span className="text-rose-700"> · {c.failed} fail</span> : null}
                            </span>
                          ) : (
                            <span className="text-slate-500">{n} record{n === 1 ? '' : 's'}</span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-right">
                          {canEdit && (
                            <Button type="button" size="sm" variant="outline" onClick={() => setRecording(l)}>
                              <ClipboardCheck className="mr-1 h-3.5 w-3.5" /> Record
                            </Button>
                          )}
                        </td>
                      </tr>,
                    ];
                    if (isOpen)
                      rows.push(
                        <tr key={`${l.sl}-x`}>
                          <td colSpan={7} className="bg-slate-50/50 px-6 py-2 text-xs">
                            <p className="text-slate-600"><b>Norms:</b> {l.norms}</p>
                            {l.stageGateText && <p className="text-amber-800"><b>Gate:</b> {l.stageGateText}</p>}
                            <table className="mt-1 min-w-full">
                              <thead className="text-left text-slate-500">
                                <tr>{['Code', 'Parameter', 'Type', 'Unit', 'Limit / rule', 'Per', 'File', ''].map((h) => <th key={h} className="px-2 py-1">{h}</th>)}</tr>
                              </thead>
                              <tbody>
                                {l.params.map((p) => (
                                  <tr key={p.code} className="border-t border-slate-100">
                                    <td className="px-2 py-1 font-mono">{p.code}</td>
                                    <td className="px-2 py-1">{p.name}</td>
                                    <td className="px-2 py-1">{p.ptype}</td>
                                    <td className="px-2 py-1">{p.unit}</td>
                                    <td className="px-2 py-1">{limitLabel(p)}</td>
                                    <td className="px-2 py-1">{p.perScope}</td>
                                    <td className="px-2 py-1">{p.evidence ? 'Yes' : ''}</td>
                                    <td className="px-2 py-1 text-right">{canEdit && (p.ptype === 'number' || p.ptype === 'number_list') && <button type="button" className="text-blue-700 hover:underline" onClick={() => setEditing(p)}>limits</button>}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                            <EventsTable events={lotEvents(l.sl)} line={l} canEdit={canEdit} onChanged={async () => { await load(); onChanged(); }} />
                          </td>
                        </tr>,
                      );
                    return rows;
                  }),
              ];
            })}
          </tbody>
        </table>
      </div>
      {recording && (
        <RecordModal
          orderId={orderId}
          line={recording}
          lotOptions={view.lotOptions}
          instruments={instruments}
          isAdmin={isAdminRole(role)}
          onClose={() => setRecording(null)}
          onSaved={async () => {
            setRecording(null);
            setOpen({ ...open, [recording.sl]: true });
            await load();
            onChanged();
          }}
        />
      )}
      {editing && <LimitModal p={editing} onClose={() => setEditing(null)} onSaved={async () => { setEditing(null); await load(); }} />}
    </div>
  );
}

function EventsTable({ events, line, canEdit, onChanged }: { events: OrderParamsView['events']; line: Line; canEdit: boolean; onChanged: () => Promise<void> }) {
  const [err, setErr] = useState('');
  if (!events.length) return <p className="mt-2 text-slate-500">No records yet.</p>;
  const shown = line.params.slice(0, 8);
  const needsFile = line.params.some((p) => p.evidence);
  const voidIt = async (id: number) => {
    const why = window.prompt('Reason for voiding this record?');
    if (!why) return;
    const r = await voidQapInspectionAction(id, why);
    if (!r.success) return setErr(r.error);
    await onChanged();
  };
  const attach = async (id: number, f: File | undefined) => {
    if (!f) return;
    try {
      const up = await upload(f);
      const r = await attachQapInspectionFileAction(id, up);
      if (!r.success) return setErr(r.error);
      await onChanged();
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  return (
    <div className="mt-2 overflow-x-auto">
      <FormError error={err} />
      <table className="min-w-full">
        <thead className="text-left text-slate-500">
          <tr>{['Date', 'Lot / mark / ref', ...shown.map((p) => p.code), 'Result', 'File', 'By', ''].map((h) => <th key={h} className="px-2 py-1">{h}</th>)}</tr>
        </thead>
        <tbody>
          {events.map((e) => (
            <tr key={e.id} className={`border-t border-slate-100 ${e.voided ? 'text-slate-400 line-through' : ''}`}>
              <td className="px-2 py-1">{e.eventDate}</td>
              <td className="px-2 py-1">{e.lotLabel}{e.markNo ? ` · ${e.markNo}` : ''}{e.subRef ? ` · ${e.subRef}` : ''}{e.sampleCount > 1 ? ` · ${e.sampleCount} pcs` : ''}</td>
              {shown.map((p) => (
                <td key={p.code} className={`px-2 py-1 ${e.bad.includes(p.code) ? 'font-bold text-rose-700' : ''}`}>{e.values[p.code] ?? ''}</td>
              ))}
              <td className={`px-2 py-1 font-semibold ${e.status === 'FAIL' ? 'text-rose-700' : 'text-emerald-700'}`}>{e.status}</td>
              <td className="px-2 py-1">
                {e.fileKey ? (
                  <a className="text-blue-700 hover:underline" href={`/api/qa/file?key=${encodeURIComponent(e.fileKey)}`} target="_blank" rel="noreferrer">{e.fileName ?? 'file'}</a>
                ) : needsFile && !e.voided ? (
                  canEdit ? <input type="file" className="w-40 text-[11px]" onChange={(x) => void attach(e.id, x.target.files?.[0])} /> : <span className="text-amber-700">to be arranged</span>
                ) : null}
              </td>
              <td className="px-2 py-1">{e.inspector}</td>
              <td className="px-2 py-1 text-right">{canEdit && !e.voided && <button type="button" className="text-rose-700 hover:underline" onClick={() => void voidIt(e.id)}>void</button>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Entry form of one QAP line (QA tab and the point-of-work QAP checks; `initial` pre-fills the lot in hand). */
export function RecordModal({
  orderId,
  line,
  lotOptions,
  instruments,
  isAdmin,
  initial,
  onClose,
  onSaved,
}: {
  orderId: number;
  line: Line;
  initial?: { lotType: QaLotType; lotId: number | null } | null;
  lotOptions: OrderParamsView['lotOptions'];
  instruments: Instrument[];
  isAdmin: boolean;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const types = lotTypesFor(line);
  const start = initial && types.includes(initial.lotType) ? initial : null;
  const [lotType, setLotType] = useState<QaLotType>(start?.lotType ?? types[0]);
  const [lotId, setLotId] = useState(start?.lotId ? String(start.lotId) : '');
  const [v, setV] = useState({ eventDate: today(), markNo: '', subRef: '', heatNo: '', sampleCount: '1', witnessedBy: 'NA', instrumentNo: '', remarks: '', instrumentOverride: '' });
  const [vals, setVals] = useState<Record<string, string>>({});
  const [file, setFile] = useState<{ key: string; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const lots = lotOptions.filter((l) => l.lotType === lotType);
  const lot = lots.find((l) => String(l.id) === lotId);
  const inst = instruments.find((i) => i.instrumentNo === v.instrumentNo);
  const instBad = !!v.instrumentNo && !instrumentUsable(inst, v.eventDate);

  const save = async () => {
    setBusy(true);
    setError('');
    const r = await addQapInspectionAction(orderId, { lineId: line.id, lotType, lotId, ...v, values: vals, fileKey: file?.key ?? '', fileName: file?.name ?? '' });
    setBusy(false);
    if (!r.success) return setError(r.error);
    if (r.data.ncrNos.length) window.alert(`Out of limit – ${r.data.ncrNos.join(', ')} raised (NCR register).`);
    await onSaved();
  };

  return (
    <Modal title={`QAP ${line.sl} – ${line.component}`} onClose={onClose} wide>
      <div className="space-y-3 text-sm">
        <p className="text-xs text-slate-600"><b>{line.characteristic}</b> · {line.quantumText} · <i>{line.norms}</i></p>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <label>
            <span className={labelCls}>Against</span>
            <select className={fieldCls} value={lotType} onChange={(e) => { setLotType(e.target.value as QaLotType); setLotId(''); }}>
              {types.map((t) => <option key={t} value={t}>{LOT_TYPE_LABEL[t]}</option>)}
            </select>
          </label>
          {lotType !== 'ORDER' && (
            <label>
              <span className={labelCls}>Lot</span>
              <select className={fieldCls} value={lotId} onChange={(e) => setLotId(e.target.value)}>
                <option value="">– pick –</option>
                {lots.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
              </select>
              {!lots.length && <span className="text-xs text-rose-700">No {LOT_TYPE_LABEL[lotType].toLowerCase()} on this order yet – record against the whole order with the mark.</span>}
            </label>
          )}
          <label>
            <span className={labelCls}>Date</span>
            <input type="date" className={fieldCls} max={today()} value={v.eventDate} onChange={(e) => setV({ ...v, eventDate: e.target.value })} />
          </label>
          <label>
            <span className={labelCls}>Mark no.</span>
            <input className={fieldCls} list="qap-marks" maxLength={100} value={v.markNo} onChange={(e) => setV({ ...v, markNo: e.target.value })} />
            <datalist id="qap-marks">{(lot?.marks ?? []).map((m) => <option key={m} value={m} />)}</datalist>
          </label>
          <label>
            <span className={labelCls}>Piece / joint / sample / batch ref.</span>
            <input className={fieldCls} maxLength={100} value={v.subRef} onChange={(e) => setV({ ...v, subRef: e.target.value })} />
          </label>
          <label>
            <span className={labelCls}>Pieces covered by this record</span>
            <input type="number" min={1} className={fieldCls} value={v.sampleCount} onChange={(e) => setV({ ...v, sampleCount: e.target.value })} />
          </label>
          {line.lotType === 'RM_LOT' && (
            <label>
              <span className={labelCls}>Heat no.</span>
              <input className={fieldCls} maxLength={100} value={v.heatNo} onChange={(e) => setV({ ...v, heatNo: e.target.value })} />
            </label>
          )}
          <label>
            <span className={labelCls}>Instrument (F-09)</span>
            <select className={fieldCls} value={v.instrumentNo} onChange={(e) => setV({ ...v, instrumentNo: e.target.value })}>
              <option value="">– none –</option>
              {instruments.map((i) => {
                const ok = instrumentUsable(i, v.eventDate);
                return <option key={i.instrumentNo} value={i.instrumentNo} disabled={!ok && !isAdmin}>{i.instrumentNo} · {i.name}{ok ? '' : ' – NOT IN CALIBRATION'}</option>;
              })}
            </select>
            {instruments.some((i) => !instrumentUsable(i, v.eventDate)) && (
              <span className="text-xs text-amber-800">Not-in-calibration instruments are locked – <a href="/quality/lab" className="font-semibold text-blue-700 underline">calibrate on Instruments (F-09) →</a></span>
            )}
          </label>
          <label>
            <span className={labelCls}>Witnessed by</span>
            <select className={fieldCls} value={v.witnessedBy} onChange={(e) => setV({ ...v, witnessedBy: e.target.value })}>
              {['NA', 'PURCHASER', 'TPI', 'NOT ATTENDED'].map((w) => <option key={w}>{w}</option>)}
            </select>
          </label>
        </div>
        {instBad && (
          <label className="block">
            <span className={labelCls}>Admin override remark (instrument not in calibration)</span>
            <input className={fieldCls} value={v.instrumentOverride} onChange={(e) => setV({ ...v, instrumentOverride: e.target.value })} />
          </label>
        )}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {line.params.map((p) => {
            const opts = optionsOf(p);
            const lim = limitLabel(p);
            const label = (
              <span className={labelCls}>
                {p.name} <span className="font-mono text-slate-400">{p.code}</span>{p.unit ? ` (${p.unit})` : ''}{lim ? <span className="font-normal text-slate-500"> · {lim}</span> : null}
                {p.perScope !== 'piece' && p.perScope !== line.lotType.toLowerCase() ? <span className="font-normal text-slate-400"> · per {p.perScope}</span> : null}
              </span>
            );
            if (p.ptype === 'file')
              return <p key={p.code} className="text-xs text-slate-500">{p.name}: attach below{p.evidence ? ' (required)' : ''}.</p>;
            return (
              <label key={p.code}>
                {label}
                {isRuleOnly(p) && (
                  <select
                    className={`${fieldCls} mb-1`}
                    aria-label={`${p.name} against the rule`}
                    value={vals[`${p.code}${RULE_SUFFIX}`] ?? ''}
                    onChange={(e) => setVals({ ...vals, [`${p.code}${RULE_SUFFIX}`]: e.target.value })}
                  >
                    <option value="">Against the rule: –</option>
                    <option value="PASS">PASS (within the rule)</option>
                    <option value="FAIL">FAIL (out of the rule = NCR)</option>
                  </select>
                )}
                {opts.length ? (
                  <select className={fieldCls} value={vals[p.code] ?? ''} onChange={(e) => setVals({ ...vals, [p.code]: e.target.value })}>
                    <option value="">–</option>
                    {opts.map((o) => <option key={o}>{o}</option>)}
                  </select>
                ) : (
                  <input
                    className={fieldCls}
                    type={p.ptype === 'date' ? 'date' : 'text'}
                    inputMode={p.ptype === 'number' ? 'decimal' : undefined}
                    placeholder={p.ptype === 'number_list' ? 'readings separated by spaces' : p.ruleFn?.includes('_OF:') ? 'computed if blank' : p.ruleText ?? ''}
                    value={vals[p.code] ?? ''}
                    onChange={(e) => setVals({ ...vals, [p.code]: e.target.value })}
                  />
                )}
              </label>
            );
          })}
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label>
            <span className={labelCls}>Evidence file{line.params.some((p) => p.evidence) ? ' (TC / NABL report / slip / DCC / photo – flagged until attached)' : ''}</span>
            <input
              type="file"
              className="text-xs"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                try {
                  setFile(await upload(f));
                } catch (x) {
                  setError((x as Error).message);
                }
              }}
            />
            {file && <span className="text-xs text-emerald-700"> {file.name}</span>}
          </label>
          <label>
            <span className={labelCls}>Remarks</span>
            <input className={fieldCls} maxLength={1500} value={v.remarks} onChange={(e) => setV({ ...v, remarks: e.target.value })} />
          </label>
        </div>
        <FormError error={error} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="button" disabled={busy} onClick={() => void save()}>{busy ? 'Saving...' : 'Save record'}</Button>
        </div>
      </div>
    </Modal>
  );
}

function LimitModal({ p, onClose, onSaved }: { p: QapParamDef; onClose: () => void; onSaved: () => Promise<void> }) {
  const s = (n: number | null) => (n === null ? '' : String(n));
  const [v, setV] = useState({ minValue: s(p.minValue), maxValue: s(p.maxValue), target: p.target ?? '', tolMinus: s(p.tolMinus), tolPlus: s(p.tolPlus), unit: p.unit ?? '', ruleText: p.ruleText ?? '', evidence: p.evidence, remarks: '' });
  const [error, setError] = useState('');
  const save = async () => {
    const r = await saveQapParamAction(p.id, v);
    if (!r.success) return setError(r.error);
    await onSaved();
  };
  return (
    <Modal title={`Limits – ${p.code} ${p.name}`} onClose={onClose}>
      <div className="grid grid-cols-2 gap-3 text-sm">
        {(['minValue', 'maxValue', 'target', 'tolMinus', 'tolPlus', 'unit'] as const).map((k) => (
          <label key={k}>
            <span className={labelCls}>{{ minValue: 'Min', maxValue: 'Max', target: 'Target', tolMinus: 'Tolerance –', tolPlus: 'Tolerance +', unit: 'Unit' }[k]}</span>
            <input className={fieldCls} value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} />
          </label>
        ))}
        <label className="col-span-2">
          <span className={labelCls}>Rule (text, printed)</span>
          <input className={fieldCls} value={v.ruleText} onChange={(e) => setV({ ...v, ruleText: e.target.value })} />
        </label>
        <label className="col-span-2 flex items-center gap-2 text-xs">
          <input type="checkbox" checked={v.evidence} onChange={(e) => setV({ ...v, evidence: e.target.checked })} /> Evidence file required
        </label>
        <label className="col-span-2">
          <span className={labelCls}>Reason / remark</span>
          <input className={fieldCls} value={v.remarks} onChange={(e) => setV({ ...v, remarks: e.target.value })} />
        </label>
      </div>
      <FormError error={error} />
      <div className="mt-3 flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
        <Button type="button" onClick={() => void save()}>Save</Button>
      </div>
    </Modal>
  );
}
