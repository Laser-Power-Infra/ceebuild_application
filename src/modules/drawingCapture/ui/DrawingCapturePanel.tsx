'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { FormError } from '@/components/Modal';
import { can } from '@/lib/auth/permissions';
import { DTR_PARAMS } from '@/lib/drawingCapture/dtrFencing';
import { HEADER_FIELDS, LOW_CONFIDENCE, type Captured } from '@/lib/drawingCapture/types';
import {
  applyCaptureToItemAction,
  generateCaptureBomAction,
  generateCaptureDrawingsAction,
  listCapturesAction,
  listItemCapturesAction,
  releaseCaptureAction,
  rerunCaptureAction,
  saveCaptureInputAction,
  updateCaptureBomLineAction,
  uploadDrawingAction,
  validateCaptureAction,
} from '@/app/actions/drawingCapture';
import { Badge, Card, Notice } from '@/modules/rm/ui/parts';
import type { CaptureList, CaptureView } from '../types';

const STATUS: Record<CaptureView['status'], { label: string; tone: 'slate' | 'amber' | 'blue' | 'green' | 'red' }> = {
  UPLOADED: { label: 'Uploaded', tone: 'slate' },
  AI_FAILED: { label: 'AI not available – enter by hand', tone: 'amber' },
  CAPTURED: { label: 'Captured', tone: 'blue' },
  BOM_DRAFT: { label: 'DRAFT BOM – to validate', tone: 'amber' },
  VALIDATED: { label: 'Validated by production', tone: 'green' },
  RELEASED: { label: 'Released to production', tone: 'green' },
  SUPERSEDED: { label: 'Superseded', tone: 'slate' },
};

function Conf({ c }: { c: Captured<unknown> | undefined }) {
  if (!c || c.value === null || c.value === '') return <span className="rounded bg-rose-100 px-1 text-[10px] font-semibold text-rose-700">missing</span>;
  const pct = Math.round(c.confidence * 100);
  const low = c.confidence < LOW_CONFIDENCE;
  return (
    <span className={`rounded px-1 text-[10px] font-semibold ${low ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-800'}`} title={c.note ?? undefined}>
      {c.source === 'MANUAL' ? 'confirmed' : `${c.source} ${pct}%`}
    </span>
  );
}

/**
 * Drawing -> BOM auto-capture on the order (Puja 28-11-2026): upload the approved drawing / GTP, the
 * app reads it (AI), the governing dimensions make a DRAFT BOM (parametric template or AI take-off),
 * part + assembly drawings are generated, production validates, then the BOM is released.
 */
export function DrawingCapturePanel({ orderId, itemId, role, onItemBom }: { orderId?: number; itemId?: number; role: string; onItemBom?: () => void }) {
  // Offer stage (Puja 30-11, P2): the same capture against a docket item's enquiry drawing / GTP.
  const offer = !!itemId;
  const canEdit = can(role, 'drawingBom.edit');
  const canValidate = can(role, 'drawingBom.validate');
  const [data, setData] = useState<CaptureList | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [showOld, setShowOld] = useState(false);

  const load = useCallback(async () => {
    const r = itemId ? await listItemCapturesAction(itemId) : await listCapturesAction(orderId);
    if (r.success) setData(r.data);
    else setError(r.error);
  }, [orderId, itemId]);
  useEffect(() => {
    void load();
  }, [load]);

  const run = async (fn: () => Promise<{ success: boolean; error?: string }>, ok: string) => {
    setBusy(true);
    setError('');
    setNotice('');
    const r = await fn();
    setBusy(false);
    if (!r.success) setError(r.error ?? 'Failed');
    else setNotice(ok);
    await load();
  };

  const upload = async () => {
    if (!file) return;
    const fd = new FormData();
    if (itemId) fd.set('itemId', String(itemId));
    else fd.set('orderId', String(orderId));
    fd.set('file', file);
    await run(() => uploadDrawingAction(fd), offer ? 'Uploaded and read (one AI reading per file).' : 'Uploaded and linked under PO documents.');
    setFile(null);
  };

  const live = (data?.captures ?? []).filter((c) => c.status !== 'SUPERSEDED');
  const old = (data?.captures ?? []).filter((c) => c.status === 'SUPERSEDED');

  return (
    <Card title={offer ? 'Assembly / BOM from the enquiry drawing / GTP' : 'Drawing → BOM (auto-capture from the approved drawing / GTP)'}>
      {offer ? (
        <p className="mb-2 text-xs text-slate-500">
          Upload the drawing / GTP that came with the enquiry (PDF, scan or photo). The app reads it once, makes the BOM per set (marks, sections, lengths) and the item assembly drawing,
          so the correct item is quoted. &quot;Use as the item BOM&quot; makes it the BOM the price is based on (confirm it below as usual).
        </p>
      ) : (
        <p className="mb-2 text-xs text-slate-500">
          Upload the approved drawing / GTP (PDF, scan or photo). The app reads the drawing details, the GTP table and the governing dimensions, makes a DRAFT BOM, and the part and
          assembly drawings. Low-confidence values are highlighted, never guessed. Production validates before the BOM is released.
        </p>
      )}
      {canEdit && (
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <input type="file" accept=".pdf,.png,.jpg,.jpeg,.webp" aria-label="Drawing / GTP file" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="text-xs" />
          <Button size="sm" disabled={!file || busy} onClick={() => void upload()}>
            {busy ? 'Working…' : 'Upload & read'}
          </Button>
          {data && !data.aiConfigured && <span className="text-xs text-amber-700">AI reading is not set up on this server – enter the dimensions by hand.</span>}
        </div>
      )}
      <FormError error={error} />
      {notice && <Notice tone="green">{notice}</Notice>}
      {!data ? (
        <p className="text-sm text-slate-500">Loading…</p>
      ) : live.length === 0 ? (
        <p className="text-sm text-slate-500">No drawing uploaded for auto-capture yet.</p>
      ) : (
        live.map((c) => <CaptureCard key={c.id} c={c} canEdit={canEdit} canValidate={canValidate && !offer} busy={busy} run={run} onItemBom={onItemBom} />)
      )}
      {old.length > 0 && (
        <div className="mt-2 text-xs">
          <button type="button" className="text-blue-700 underline" onClick={() => setShowOld((x) => !x)}>
            {showOld ? 'Hide' : 'Show'} {old.length} superseded revision(s)
          </button>
          {showOld && (
            <ul className="mt-1 list-disc pl-5 text-slate-600">
              {old.map((c) => (
                <li key={c.id}>
                  Rev {c.rev} · {c.fileName} · {new Date(c.createdAt).toLocaleString('en-IN')} · Superseded
                  {c.drawings.length > 0 && ` · ${c.drawings.length} drawing(s) superseded`}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Card>
  );
}

type Run = (fn: () => Promise<{ success: boolean; error?: string }>, ok: string) => Promise<void>;

function CaptureCard({ c, canEdit, canValidate, busy, run, onItemBom }: { c: CaptureView; canEdit: boolean; canValidate: boolean; busy: boolean; run: Run; onItemBom?: () => void }) {
  const offer = c.itemId !== null;
  const locked = c.status === 'RELEASED';
  const [params, setParams] = useState<Record<string, { value: string; confirm: boolean }>>(() =>
    Object.fromEntries(DTR_PARAMS.map((d) => [d.key, { value: c.params[d.key]?.value != null ? String(c.params[d.key].value) : '', confirm: false }])),
  );
  const [header, setHeader] = useState<Record<string, string>>(() => Object.fromEntries(HEADER_FIELDS.map((f) => [f.key, c.capture.header[f.key]?.value ?? ''])));
  const [template, setTemplate] = useState(c.template ?? 'DTR_FENCING');
  const [sets, setSets] = useState(c.sets ? String(c.sets) : '');
  const [remarks, setRemarks] = useState('');
  const st = STATUS[c.status];

  const save = () => run(() => saveCaptureInputAction(c.id, { params, header, template, sets }), 'Saved (typed / confirmed values are logged).');
  const parts = c.drawings.filter((d) => d.kind === 'PART' && d.status !== 'SUPERSEDED');
  const assy = c.drawings.find((d) => d.kind === 'ASSEMBLY' && d.status !== 'SUPERSEDED');

  return (
    <div className="mb-4 rounded-lg border border-slate-200 p-3">
      <div className="mb-2 flex flex-wrap items-center gap-2 text-sm">
        <b>Rev {c.rev}</b> · {c.fileName} <Badge tone={st.tone}>{st.label}</Badge>
        <span className="text-xs text-slate-500">
          by {c.createdBy ?? '–'} · {new Date(c.createdAt).toLocaleString('en-IN')}
          {c.aiModel ? ` · read by ${c.aiModel}` : ''}
          {c.validatedBy ? ` · validated by ${c.validatedBy}` : ''}
          {c.releasedBy ? ` · released by ${c.releasedBy} (BOM upload #${c.bomUploadId})` : ''}
        </span>
        {canEdit && !locked && (
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(() => rerunCaptureAction(c.id), 'Read again.')}>
            Re-read with AI
          </Button>
        )}
      </div>
      {c.aiError && <Notice tone="amber">{c.aiError}</Notice>}

      <div className="grid gap-3 lg:grid-cols-2">
        <div>
          <h4 className="mb-1 text-xs font-bold text-slate-600">Drawing details</h4>
          <table className="w-full text-xs">
            <tbody>
              {HEADER_FIELDS.map((f) => {
                const cv = c.capture.header[f.key];
                const low = !cv || cv.value === null || cv.confidence < LOW_CONFIDENCE;
                return (
                  <tr key={f.key} className={low ? 'bg-amber-50' : ''}>
                    <td className="py-0.5 pr-2 text-slate-500">{f.label}</td>
                    <td className="py-0.5">
                      <input aria-label={f.label} disabled={!canEdit || locked} className="w-full rounded border border-slate-300 px-1 py-0.5" value={header[f.key] ?? ''} onChange={(e) => setHeader((h) => ({ ...h, [f.key]: e.target.value }))} />
                    </td>
                    <td className="pl-1"><Conf c={cv} /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {c.capture.gtp.length > 0 && (
            <>
              <h4 className="mb-1 mt-2 text-xs font-bold text-slate-600">GTP particulars</h4>
              <table className="w-full text-xs">
                <thead className="text-left text-slate-500"><tr><th>Item</th><th>Section / size</th><th>Specification</th><th>Finish</th><th>Std</th></tr></thead>
                <tbody>
                  {c.capture.gtp.map((g, i) => (
                    <tr key={i} className={g.confidence < LOW_CONFIDENCE ? 'bg-amber-50' : ''}>
                      <td>{g.item}</td><td>{g.section}</td><td>{g.specification}</td><td>{g.finish}</td><td>{g.standard}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
          {c.capture.remarks.length > 0 && (
            <ul className="mt-2 list-disc pl-5 text-xs">
              {c.capture.remarks.map((r, i) => (
                <li key={i} className={r.kind === 'HANDWRITTEN_CORRECTION' ? 'font-semibold text-amber-800' : 'text-slate-600'}>
                  {r.kind === 'HANDWRITTEN_CORRECTION' ? 'Client correction (check): ' : ''}{r.text}
                </li>
              ))}
            </ul>
          )}
        </div>
        <div>
          <h4 className="mb-1 text-xs font-bold text-slate-600">BOM basis</h4>
          <div className="mb-2 flex flex-wrap gap-2 text-xs">
            <label className="flex items-center gap-1">
              Template
              <select disabled={!canEdit || locked} className="rounded border border-slate-300 px-1 py-0.5" value={template} onChange={(e) => setTemplate(e.target.value as typeof template)}>
                <option value="DTR_FENCING">DTR fencing (parametric)</option>
                <option value="AI_TAKEOFF">Other drawing – AI take-off</option>
              </select>
            </label>
            <label className="flex items-center gap-1">
              No. of sets
              <input disabled={!canEdit || locked} inputMode="numeric" className="w-20 rounded border border-slate-300 px-1 py-0.5" value={sets} onChange={(e) => setSets(e.target.value)} />
            </label>
          </div>
          {template === 'DTR_FENCING' ? (
            <table className="w-full text-xs">
              <tbody>
                {DTR_PARAMS.map((d) => {
                  const cv = c.params[d.key];
                  const low = !cv || cv.confidence < LOW_CONFIDENCE;
                  return (
                    <tr key={d.key} className={low && d.key !== 'POST_SPACING' ? 'bg-amber-50' : ''}>
                      <td className="py-0.5 pr-2 text-slate-600" title={d.hint}>{d.label}</td>
                      <td className="py-0.5">
                        <input
                          aria-label={d.label}
                          disabled={!canEdit || locked}
                          inputMode="numeric"
                          className="w-24 rounded border border-slate-300 px-1 py-0.5 text-right"
                          value={params[d.key]?.value ?? ''}
                          placeholder={d.key === 'POST_SPACING' ? 'none' : 'enter'}
                          onChange={(e) => setParams((p) => ({ ...p, [d.key]: { ...p[d.key], value: e.target.value } }))}
                        />
                      </td>
                      <td className="pl-1"><Conf c={cv} /></td>
                      <td className="pl-1">
                        {cv && cv.source === 'AI' && canEdit && !locked && (
                          <label className="flex items-center gap-1 text-[11px]">
                            <input type="checkbox" checked={params[d.key]?.confirm ?? false} onChange={(e) => setParams((p) => ({ ...p, [d.key]: { ...p[d.key], confirm: e.target.checked } }))} />
                            confirm
                          </label>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : (
            <p className="text-xs text-slate-600">{c.capture.members.length} member(s) captured by AI; lengths / qty not on the drawing stay blank and flagged.</p>
          )}
          {canEdit && !locked && (
            <div className="mt-2 flex flex-wrap gap-2">
              <Button size="sm" variant="outline" disabled={busy} onClick={() => void save()}>Save values</Button>
              <Button size="sm" disabled={busy} onClick={() => void run(async () => { const s = await saveCaptureInputAction(c.id, { params, header, template, sets }); return s.success ? generateCaptureBomAction(c.id) : s; }, 'DRAFT BOM generated.')}>
                Save & generate BOM
              </Button>
            </div>
          )}
        </div>
      </div>

      {c.bom && <BomTable c={c} canFix={(canValidate || (offer && canEdit)) && !locked} run={run} />}

      {c.bom && (
        <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
          {canEdit && !locked && (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(() => generateCaptureDrawingsAction(c.id), 'Part and assembly drawings generated; older ones superseded.')}>
              {offer ? (assy ? 'Regenerate assembly drawing' : 'Generate assembly drawing') : parts.length ? 'Regenerate part + assembly drawings' : 'Generate part + assembly drawings'}
            </Button>
          )}
          {offer && canEdit && (
            <Button
              size="sm"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  const r = await applyCaptureToItemAction(c.id);
                  if (r.success) onItemBom?.();
                  return r;
                }, 'Item BOM made from the drawing (new BOM version, draft) – check and confirm it below.')
              }
            >
              {c.itemBomId ? 'Use again as the item BOM (new version)' : 'Use as the item BOM (price basis)'}
            </Button>
          )}
          {offer && c.itemBomId && <span className="text-emerald-700">Item BOM #{c.itemBomId} made from this drawing</span>}
          {assy && (
            <a className="font-semibold text-blue-700 underline" href={`/api/generated-drawings/${assy.id}`} target="_blank" rel="noreferrer">
              Assembly {assy.drawingNo} Rev {assy.rev} ({assy.status.toLowerCase()})
            </a>
          )}
          {parts.length > 0 && <span className="text-slate-500">Production drawings:</span>}
          {parts.map((d) => (
            <a key={d.id} className="text-blue-700 underline" href={`/api/generated-drawings/${d.id}`} target="_blank" rel="noreferrer" title={`${d.drawingNo} Rev ${d.rev} (${d.status})`}>
              {d.markNo}
            </a>
          ))}
        </div>
      )}

      {c.bom && !locked && !offer && (
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-2 text-xs">
          {canValidate && c.status !== 'VALIDATED' && (
            <>
              <input aria-label="Validation remarks" placeholder="Validation remarks (checked against the drawing)" className="w-72 rounded border border-slate-300 px-1 py-0.5" value={remarks} onChange={(e) => setRemarks(e.target.value)} />
              <Button size="sm" disabled={busy || !parts.length} onClick={() => void run(() => validateCaptureAction(c.id, remarks), 'Validated by production.')}>
                Validate BOM + drawings
              </Button>
            </>
          )}
          {canEdit && c.status === 'VALIDATED' && (
            <Button
              size="sm"
              disabled={busy}
              onClick={() => {
                const replace = window.confirm('Release this BOM to production? It becomes the order BOM (a new BOM version, confirmed on the BOM tab as usual) for the indent, cutting plan and job cards.');
                if (replace) void run(() => releaseCaptureAction(c.id, true), 'Released: the BOM is now the order BOM (BOM tab).');
              }}
            >
              Release to production
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

function BomTable({ c, canFix, run }: { c: CaptureView; canFix: boolean; run: Run }) {
  const bom = c.bom!;
  const fix = (mark: string, field: 'lengthMm' | 'qtyPerSet', current: number | null) => {
    const v = window.prompt(`${mark}: new ${field === 'lengthMm' ? 'cut length (mm)' : 'qty per set'}`, current === null ? '' : String(current));
    if (v === null || v.trim() === '') return;
    void run(() => updateCaptureBomLineAction(c.id, mark, { [field]: Number(v) }), `${mark} corrected (logged).`);
  };
  const n = (v: number | null, d = 0) => (v === null ? '–' : v.toLocaleString('en-IN', { maximumFractionDigits: d }));
  return (
    <div className="mt-3">
      <h4 className="mb-1 text-xs font-bold text-slate-600">
        {c.status === 'VALIDATED' || c.status === 'RELEASED' ? 'BOM' : 'DRAFT BOM – until production validates'} · {bom.template === 'DTR_FENCING' ? 'DTR fencing template' : 'AI take-off'} · {bom.sets} sets · {n(bom.wtPerSetKg, 1)} kg / set · {n(bom.totalWtKg)} kg total
      </h4>
      <div className="max-h-[28rem] overflow-auto">
        <table className="min-w-full text-xs">
          <thead className="sticky top-0 bg-slate-50 text-left text-slate-500">
            <tr>{['Mark', 'Member / item', 'Section', 'kg/m', 'Length', 'Qty/set', 'Unit wt', 'Wt/set', 'Total qty', 'Total kg', 'Basis', 'Check'].map((h) => <th key={h} className="px-1.5 py-1">{h}</th>)}</tr>
          </thead>
          <tbody>
            {bom.lines.map((l) => {
              const low = l.confidence < LOW_CONFIDENCE;
              return (
                <tr key={l.mark} className={`border-t border-slate-100 align-top ${low ? 'bg-amber-50' : ''}`}>
                  <td className="px-1.5 py-1 font-semibold">{l.mark}</td>
                  <td className="px-1.5 py-1">{l.member} – {l.item}</td>
                  <td className="px-1.5 py-1">{l.section}</td>
                  <td className="px-1.5 py-1 text-right tabular-nums">{n(l.kgPerM, 4)}</td>
                  <td className="px-1.5 py-1 text-right tabular-nums">
                    {canFix && l.category === 'STRUCTURE' ? <button type="button" className="underline decoration-dotted" onClick={() => fix(l.mark, 'lengthMm', l.lengthMm)}>{n(l.lengthMm)}</button> : n(l.lengthMm)}
                  </td>
                  <td className="px-1.5 py-1 text-right tabular-nums">
                    {canFix ? <button type="button" className="underline decoration-dotted" onClick={() => fix(l.mark, 'qtyPerSet', l.qtyPerSet)}>{l.qtyPerSet}</button> : l.qtyPerSet}
                  </td>
                  <td className="px-1.5 py-1 text-right tabular-nums">{n(l.unitWtKg, 3)}</td>
                  <td className="px-1.5 py-1 text-right tabular-nums">{n(l.wtPerSetKg, 2)}</td>
                  <td className="px-1.5 py-1 text-right tabular-nums">{n(l.totalQty)}</td>
                  <td className="px-1.5 py-1 text-right tabular-nums">{n(l.totalWtKg)}</td>
                  <td className="max-w-[16rem] px-1.5 py-1 text-slate-500">{l.basis}</td>
                  <td className="max-w-[16rem] px-1.5 py-1 text-amber-800">{l.flags.join('; ')}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {bom.openPoints.length > 0 && (
        <ul className="mt-2 list-disc pl-5 text-xs text-amber-800">
          {bom.openPoints.map((p, i) => <li key={i}>{p}</li>)}
        </ul>
      )}
    </div>
  );
}
