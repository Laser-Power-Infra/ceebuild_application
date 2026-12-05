'use client';

import { MoreItems } from '@/components/MoreList';
import { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { FormError, Modal, fieldCls, labelCls } from '@/components/Modal';
import { Badge, Card } from '@/modules/rm/ui/parts';
import { fileLink } from '@/lib/drawingmap/links';
import {
  confirmPartCodeAction,
  generatePartCodeDrawingAction,
  partCodeStartOptionsAction,
  partCodesAction,
  removePartCodeMarkAction,
  runPartCodeSuggestionsAction,
  splitPartCodeAction,
  startByPartCodeAction,
} from '@/app/actions/partCodes';
import type { StartOption } from '@/modules/production/jobTypes';
import type { PartCodeView, PartCodesPageData, SuggestionRunResult } from '../types';

const TONE = { SUGGESTED: 'amber', CONFIRMED: 'green', SPLIT: 'slate', REJECTED: 'slate', DETACHED: 'red' } as const;

/**
 * /planning/part-codes – common part codes (Puja 30-11, item 24). Identical part geometry across marks
 * and orders is suggested as one part code; production (Satya) confirms, rejects or splits. Shop-floor
 * done / pending by part code, marking / stamping / galvanising by mark and PO.
 */
export function PartCodesPage() {
  const [data, setData] = useState<PartCodesPageData | null>(null);
  const [showSplit, setShowSplit] = useState(false);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [run, setRun] = useState<SuggestionRunResult | null>(null);
  const [splitting, setSplitting] = useState<{ kind: 'code' | 'mark'; id: number; label: string } | null>(null);
  const [starting, setStarting] = useState<PartCodeView | null>(null);

  const load = useCallback(() => {
    void partCodesAction(showSplit).then((r) => (r.success ? setData(r.data) : setError(r.error)));
  }, [showSplit]);
  useEffect(load, [load]);

  const act = async <T,>(fn: () => Promise<{ success: true; data: T } | { success: false; error: string }>, ok: (d: T) => string) => {
    setBusy(true);
    setError('');
    setMsg('');
    const r = await fn();
    setBusy(false);
    if (!r.success) return setError(r.error);
    setMsg(ok(r.data));
    load();
  };

  const canValidate = !!data?.canValidate;
  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">Part codes</h1>
        <p className="text-xs text-slate-500">
          Marks with identical geometry (section, grade, cut length, holes – dia / position / pitch / edge distance –, notches / end cuts, bends, weld prep) across all open orders share one part code and
          one production drawing. The app only suggests; production confirms. Cutting, punching, drilling and bending run by part code; marking / stamping onwards by mark and PO (delivery-date priority).
          Finish, client mark and stamping stay on the mark.
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {canValidate && (
          <>
            <Button size="sm" disabled={busy} onClick={() => void act(() => runPartCodeSuggestionsAction(false), (d) => (setRun(d), `${d.newCodes} new suggestion(s), ${d.addedToExisting} mark(s) added to existing codes, ${d.detached} detached.`))}>
              Compare geometry &amp; suggest
            </Button>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => void act(() => runPartCodeSuggestionsAction(true), (d) => (setRun(d), 'Dry run: nothing saved.'))}>
              Dry run (counts only)
            </Button>
          </>
        )}
        <label className="flex items-center gap-1 text-xs text-slate-600">
          <input type="checkbox" checked={showSplit} onChange={(e) => setShowSplit(e.target.checked)} /> Show split / rejected codes
        </label>
      </div>
      <FormError error={error} />
      {msg && <p className="text-sm text-emerald-700">{msg}</p>}
      {run && <RunSummary run={run} />}
      {!data ? (
        <p className="text-sm text-slate-500">{error ? '' : 'Loading…'}</p>
      ) : data.codes.length === 0 ? (
        <Card>
          <p className="text-sm text-slate-500">No part codes yet. Part codes are suggested only for marks whose holes / notches / bends are captured from the drawing.</p>
        </Card>
      ) : (
        data.codes.map((c) => (
          <Card
            key={c.id}
            title={
              <span className="flex flex-wrap items-center gap-2">
                <b>{c.code}</b>
                <Badge tone={TONE[c.status]}>{c.status}</Badge>
                <span className="text-xs font-normal text-slate-600">
                  {c.section ?? c.sectionKey} · {c.grade ?? 'grade ?'} · {c.lengthMm} mm · {c.marks.filter((m) => m.status === 'SUGGESTED' || m.status === 'CONFIRMED').length} mark(s) on {c.orders} order(s)
                </span>
                {c.drawingFileId && (
                  <a className="text-xs font-normal text-blue-700 underline" href={fileLink(c.drawingFileId)} target="_blank" rel="noreferrer">
                    production drawing {c.drawingNo}
                  </a>
                )}
              </span>
            }
            actions={
              canValidate && c.status !== 'SPLIT' ? (
                <div className="flex gap-1">
                  {c.marks.some((m) => m.status === 'SUGGESTED') && (
                    <Button size="sm" disabled={busy} onClick={() => void act(() => confirmPartCodeAction(c.id), (d) => `${c.code}: ${d.confirmed} mark(s) confirmed. ${d.drawing ?? ''}`)}>
                      Confirm
                    </Button>
                  )}
                  {c.status === 'CONFIRMED' && (
                    <>
                      <Button size="sm" variant="outline" disabled={busy} onClick={() => setStarting(c)}>
                        Start cutting
                      </Button>
                      <Button size="sm" variant="outline" disabled={busy} onClick={() => void act(() => generatePartCodeDrawingAction(c.id), (d) => d.note)}>
                        {c.drawingFileId ? 'Re-generate drawing' : 'Generate drawing'}
                      </Button>
                    </>
                  )}
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => setSplitting({ kind: 'code', id: c.id, label: c.status === 'CONFIRMED' ? `Split ${c.code} back to marks` : `Reject ${c.code}` })}>
                    {c.status === 'CONFIRMED' ? 'Split' : 'Reject'}
                  </Button>
                </div>
              ) : null
            }
          >
            {c.note && <p className="mb-1 text-xs text-amber-700">{c.note}</p>}
            {c.splitReason && <p className="mb-1 text-xs text-slate-500">Split by {c.splitBy} {c.splitAt?.slice(0, 10)}: {c.splitReason}</p>}
            <p className="mb-2 text-xs text-slate-600">Geometry: {c.features.length ? c.features.map((f) => f.text).join(' · ') : 'cut only'}</p>
            <p className="mb-2 text-xs">
              <b>Part code (shop floor):</b> planned {c.shop.planned} · cut {c.shop.cut} · through all shop steps {c.shop.ready} · pending {c.shop.pending}
              {c.shop.steps.map((s) => ` · ${s.key} ${s.done}/${s.planned}`).join('')}
            </p>
            <div className="overflow-x-auto">
              <table className="min-w-full text-xs">
                <thead className="text-left text-slate-500">
                  <tr>
                    {['PO', 'Delivery', 'Mark', 'Drawing', 'Status', 'Need', 'Cut', 'Shop done', 'Allocated', 'Stamped', 'Galv out / in', 'Pending', ''].map((h) => (
                      <th key={h} className="px-2 py-1 font-bold">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {c.marks.map((m) => (
                    <tr key={m.linkId} className={`border-t border-slate-100 ${m.status === 'REJECTED' || m.status === 'DETACHED' ? 'text-slate-400' : ''}`}>
                      <td className="px-2 py-1">
                        <a className="text-blue-700 hover:underline" href={`/orders/${m.orderId}`}>{m.poNumber}</a>
                        <div className="text-[11px] text-slate-500">{m.client}</div>
                      </td>
                      <td className="px-2 py-1">{m.deliveryDue ?? '–'}</td>
                      <td className="px-2 py-1 font-semibold">{m.markNo}</td>
                      <td className="px-2 py-1">{m.drawingNo ?? '–'}{m.drawingRev ? ` r${m.drawingRev}` : ''}</td>
                      <td className="px-2 py-1">
                        <Badge tone={TONE[m.status]}>{m.status}</Badge>
                        {m.reason && <div className="text-[11px]">{m.reason}</div>}
                      </td>
                      <td className="px-2 py-1 text-right tabular-nums">{m.need}</td>
                      <td className="px-2 py-1 text-right tabular-nums">{m.cut}</td>
                      <td className="px-2 py-1 text-right tabular-nums">{m.shopDone}</td>
                      <td className="px-2 py-1 text-right tabular-nums">{m.allocated}</td>
                      <td className="px-2 py-1 text-right tabular-nums">{m.stamped}</td>
                      <td className="px-2 py-1 text-right tabular-nums">{m.galvSent} / {m.galvReceived}</td>
                      <td className="px-2 py-1 text-right tabular-nums">{m.pending}</td>
                      <td className="px-2 py-1">
                        {canValidate && (m.status === 'SUGGESTED' || m.status === 'CONFIRMED') && c.status !== 'SPLIT' && (
                          <button type="button" className="text-[11px] text-rose-700 underline" onClick={() => setSplitting({ kind: 'mark', id: m.linkId, label: `Take ${m.markNo} (PO ${m.poNumber}) out of ${c.code}` })}>
                            take out
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        ))
      )}
      {splitting && (
        <ReasonDialog
          title={splitting.label}
          onClose={() => setSplitting(null)}
          onSave={(reason) =>
            void act(
              () => (splitting.kind === 'code' ? splitPartCodeAction(splitting.id, reason) : removePartCodeMarkAction(splitting.id, reason)),
              () => 'Done (logged).',
            ).then(() => setSplitting(null))
          }
        />
      )}
      {starting && <StartDialog code={starting} onClose={() => setStarting(null)} onDone={(m) => (setMsg(m), setStarting(null), load())} />}
    </div>
  );
}

function RunSummary({ run }: { run: SuggestionRunResult }) {
  return (
    <Card title={run.dryRun ? 'Dry run – nothing saved' : 'Suggestion run'}>
      <p className="text-xs text-slate-700">
        {run.orders} open order(s) · {run.marks} mark(s) · {run.marksComplete} with complete geometry · {run.marksWithoutFeatures} without captured features · {run.newCodes} new suggested code(s) covering{' '}
        {run.newCodeMarks} mark(s) · {run.addedToExisting} added to existing codes · {run.detached} detached (drawing revised), {run.movedToNewCode} moved to a new code · held back: {run.heldBackGroups} group(s) /{' '}
        {run.heldBackMarks} mark(s) (geometry incomplete – features not captured).
      </p>
      {run.heldBack.length > 0 && (
        <details className="mt-2 text-xs">
          <summary className="cursor-pointer text-slate-600">Held back – same section / grade / cut length, holes / notches / bends not captured ({run.heldBack.length})</summary>
          <ul className="mt-1 list-disc pl-5">
            <MoreItems
              items={run.heldBack}
              limit={200}
              render={(h) => (
              <li key={h.baseKey}>
                {h.section} · {h.grade} · {h.lengthMm} mm: {h.marks.map((m) => `${m.markNo} (${m.poNumber})${m.complete ? '' : '*'}`).join(', ')}
              </li>
              )}
            />
          </ul>
          <p className="mt-1 text-slate-500">* features not captured: enter the operations from the approved drawing (order → Production → held marks) and run again.</p>
        </details>
      )}
    </Card>
  );
}

function ReasonDialog({ title, onClose, onSave }: { title: string; onClose: () => void; onSave: (reason: string) => void }) {
  const [reason, setReason] = useState('');
  return (
    <Modal title={title} onClose={onClose}>
      <label className={labelCls}>Reason (logged)</label>
      <textarea className={fieldCls} rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />
      <div className="mt-3 flex justify-end gap-2">
        <Button size="sm" variant="outline" onClick={onClose}>Cancel</Button>
        <Button size="sm" disabled={!reason.trim()} onClick={() => onSave(reason)}>Save</Button>
      </div>
    </Modal>
  );
}

function StartDialog({ code, onClose, onDone }: { code: PartCodeView; onClose: () => void; onDone: (msg: string) => void }) {
  const [opts, setOpts] = useState<StartOption[] | null>(null);
  const [pick, setPick] = useState('');
  const [nos, setNos] = useState('');
  const [machine, setMachine] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    void partCodeStartOptionsAction(code.id).then((r) => (r.success ? setOpts(r.data) : setError(r.error)));
  }, [code.id]);
  const sel = opts?.find((o) => `${o.sectionKey}|${o.barLengthMm}` === pick);
  return (
    <Modal title={`Start cutting – part code ${code.code}`} onClose={onClose}>
      <FormError error={error} />
      {!opts ? (
        <p className="text-sm text-slate-500">Loading…</p>
      ) : opts.length === 0 ? (
        <p className="text-sm text-slate-500">No reserved bars for this part code&apos;s marks yet (generate the production plan of the orders first).</p>
      ) : (
        <div className="flex flex-col gap-2">
          <label className={labelCls}>Section / bar length</label>
          <select className={fieldCls} value={pick} onChange={(e) => setPick(e.target.value)}>
            <option value="">Choose…</option>
            {opts.map((o) => (
              <option key={`${o.sectionKey}|${o.barLengthMm}`} value={`${o.sectionKey}|${o.barLengthMm}`}>
                {o.sectionLabel} @ {o.barLengthMm} mm – {o.freeBars} bar(s) free ({o.jobs.map((j) => j.poNumber).join(', ')})
              </option>
            ))}
          </select>
          <label className={labelCls}>Bars taken up now</label>
          <input className={fieldCls} value={nos} onChange={(e) => setNos(e.target.value)} inputMode="numeric" />
          <label className={labelCls}>Machine (optional)</label>
          <input className={fieldCls} value={machine} onChange={(e) => setMachine(e.target.value)} />
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="outline" onClick={onClose}>Cancel</Button>
            <Button
              size="sm"
              disabled={!sel || !nos}
              onClick={() =>
                void startByPartCodeAction(code.id, { sectionKey: sel!.sectionKey, barLengthMm: sel!.barLengthMm, nos, machineCode: machine }).then((r) =>
                  r.success ? onDone(`Job card ${r.data.combinedNo} started for ${code.code} (${r.data.cards.length} order portion(s)).`) : setError(r.error),
                )
              }
            >
              Start
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
