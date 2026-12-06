'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { fixLineContextAction, fixLinePreviewAction, fixLineSaveAction } from '@/app/actions/drawingmap';
import type { FixLineContext, FixLineResult } from '@/modules/drawingmap/server/fixLine';
import type { FixChange } from '@/lib/drawingmap/fixLine';

// M14 "Fix line" (Puja 06-12-2026) – replaces "Correction" on Approve indent lines. BOM owner / Admin edit; everyone
// else sees the same panel read-only. Reason required; optional reference document; "Apply to N similar lines" shows
// the preview first; after saving the line's new state, auto-check result and indent cover are shown.

type Mode = 'FIX' | 'BOM_RIGHT' | 'DRAWING_RIGHT';
type Preview = { changes: FixChange[]; errors: string[]; similar: { pieceId: number; markNo: string; changes: FixChange[] }[] };
const inp = 'h-8 w-full rounded border border-slate-300 px-2 text-sm';
const chg = (c: FixChange[]) => (c.length ? c.map((x) => `${x.label} ${x.old ?? '–'} → ${x.new ?? '–'}`).join(', ') : 'no change');

export function FixLineDialog({ orderId, pieceId, label, onDone }: { orderId: number; pieceId: number; label: string; onDone: (msg: string, ok: boolean) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const router = useRouter();
  const [ctx, setCtx] = useState<FixLineContext | null>(null);
  const [err, setErr] = useState('');
  const [mode, setMode] = useState<Mode>('FIX');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [pick, setPick] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<FixLineResult | null>(null);

  const open = async () => {
    ref.current?.showModal();
    setErr('');
    setResult(null);
    setPreview(null);
    setMode('FIX');
    const r = await fixLineContextAction(orderId, pieceId).catch(() => null);
    if (!r) return setErr('The server did not answer. Close and try again.');
    if (r.success) setCtx(r.data);
    else setErr(r.error);
  };
  const fields = () => {
    const d = new FormData(formRef.current!);
    const o: Record<string, string> = {};
    for (const k of ['markNo', 'drawingNo', 'sectionKey', 'lengthMm', 'qtyPerSet', 'sets', 'kgPerM']) if (d.has(k)) o[k] = String(d.get(k));
    return o;
  };
  const doPreview = async (m: Mode) => {
    setMode(m);
    setBusy(true);
    const r = await fixLinePreviewAction(orderId, pieceId, m, fields()).catch(() => null);
    setBusy(false);
    if (!r) return setErr('Preview failed – the server did not answer.');
    if (!r.success) return setErr(r.error);
    setErr('');
    setPreview(r.data);
    setPick(new Set());
  };
  const save = async () => {
    const d = new FormData(formRef.current!);
    d.set('orderId', String(orderId));
    d.set('pieceId', String(pieceId));
    d.set('mode', mode);
    d.set('applyTo', [...pick].join(','));
    if (mode !== 'FIX') for (const k of ['markNo', 'drawingNo', 'sectionKey', 'lengthMm', 'qtyPerSet', 'sets', 'kgPerM']) d.delete(k);
    setBusy(true);
    let r: Awaited<ReturnType<typeof fixLineSaveAction>> | null = null;
    try {
      r = await fixLineSaveAction(d);
    } catch {
      r = null;
    } finally {
      setBusy(false);
    }
    if (!r) return setErr('Not saved – the server did not answer. Reload and try again.');
    if (!r.success) return setErr(r.error);
    setResult(r.data);
    setErr('');
    onDone(r.data.message, true);
    router.refresh();
  };
  const setField = (k: string, v: string) => {
    const el = formRef.current?.elements.namedItem(k) as HTMLInputElement | null;
    if (el) el.value = v;
    setPreview(null);
  };

  const c = ctx;
  const ro = !c?.canFix;
  return (
    <>
      <button type="button" className="rounded border border-amber-400 px-2 py-0.5 text-[11px] font-semibold text-amber-800" onClick={() => void open()}>
        {label}
      </button>
      <dialog ref={ref} className="w-[min(860px,96vw)] rounded-xl p-0 shadow-2xl backdrop:bg-black/40" onClick={(e) => e.target === ref.current && ref.current?.close()}>
        <div className="flex items-center gap-2 border-b bg-slate-50 px-4 py-3">
          <b className="mr-auto text-base">Fix line{c ? ` – ${c.line.markNo ?? `row ${c.line.rowNo} (no mark)`}` : ''}</b>
          <button type="button" className="rounded px-2 text-lg leading-none text-slate-600 hover:bg-slate-200" aria-label="Close" onClick={() => ref.current?.close()}>✕</button>
        </div>
        <div className="grid max-h-[80vh] gap-3 overflow-auto p-4 text-sm">
          {!c && !err && <p className="text-slate-500">Loading…</p>}
          {err && <p className="rounded bg-rose-50 p-2 text-rose-700">{err}</p>}
          {c && (
            <>
              <p className="text-xs text-slate-600">
                {c.line.item} · {c.line.description ?? ''} · BOM owner {c.bomOwner ?? '–'}
                {ro && <b className="ml-2 text-amber-700">{c.whyNot}</b>}
              </p>
              {c.line.flags.length > 0 && (
                <ul className="list-disc pl-5 text-xs text-rose-700">
                  {c.line.flags.map((f) => <li key={f}>{f}</li>)}
                </ul>
              )}

              {/* BOM line vs drawing record */}
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-left text-slate-600">
                  <tr><th className="p-1"></th><th className="p-1">Mark</th><th className="p-1">Drawing</th><th className="p-1">Section</th><th className="p-1">Cut length</th><th className="p-1">Qty / set</th><th className="p-1">Sets</th><th className="p-1">Total</th><th className="p-1">kg/m</th></tr>
                </thead>
                <tbody>
                  <tr className="border-t"><td className="p-1 font-semibold">BOM line</td><td className="p-1">{c.line.markNo ?? <b className="text-rose-700">blank</b>}</td><td className="p-1">{c.line.drawingNo ?? '–'}</td><td className="p-1">{c.line.section ?? '–'}</td><td className="p-1">{c.line.lengthMm ?? '–'}</td><td className="p-1">{c.line.qtyPerSet ?? '–'}</td><td className="p-1">{c.line.sets ?? '–'}</td><td className="p-1">{c.line.totalQty ?? '–'}</td><td className="p-1">{c.line.kgPerM ?? '–'}</td></tr>
                  <tr className="border-t"><td className="p-1 font-semibold">Drawing record</td><td className="p-1">{c.drawing?.mark ?? '–'}</td><td className="p-1">{c.drawing ? `${c.drawing.drawingNo} r${c.drawing.revision}` : 'not on a drawing'}</td><td className="p-1">{c.drawing?.section ?? '–'}</td><td className="p-1">{c.drawing?.lengthMm ?? '–'}</td><td className="p-1">{c.drawing?.qtyPerSet ?? '–'}</td><td className="p-1"></td><td className="p-1"></td><td className="p-1">{c.masterKgm !== null ? `${c.masterKgm} (master)` : '–'}</td></tr>
                </tbody>
              </table>

              {c.mismatch.length > 0 && c.drawing && (
                <div className="rounded border border-amber-300 bg-amber-50 p-2 text-xs">
                  <b>BOM and drawing record differ:</b> {c.mismatch.join(' · ')}
                  {!ro && (
                    <div className="mt-1 flex flex-wrap gap-2">
                      {c.drawing.editable && <button type="button" className="rounded bg-sky-700 px-2 py-1 font-semibold text-white" disabled={busy} onClick={() => void doPreview('BOM_RIGHT')}>BOM is right – update drawing record{c.similar.BOM_RIGHT ? ` (+${c.similar.BOM_RIGHT} similar)` : ''}</button>}
                      <button type="button" className="rounded bg-amber-700 px-2 py-1 font-semibold text-white" disabled={busy} onClick={() => void doPreview('DRAWING_RIGHT')}>Drawing is right – update BOM{c.similar.DRAWING_RIGHT ? ` (+${c.similar.DRAWING_RIGHT} similar)` : ''}</button>
                    </div>
                  )}
                </div>
              )}

              <div className="rounded border bg-slate-50 p-2 text-xs">
                <b>Weight:</b> {c.weight.text}
                {!ro && c.masterKgm !== null && c.line.kgPerM !== c.masterKgm && <button type="button" className="ml-2 rounded border px-2 py-0.5 font-semibold" onClick={() => setField('kgPerM', String(c.masterKgm))}>Use master kg/m ({c.masterKgm})</button>}
                {!ro && c.weight.likeSection && <button type="button" className="ml-2 rounded border px-2 py-0.5 font-semibold" onClick={() => setField('sectionKey', c.weight.likeSection!.sectionKey)}>Set section {c.weight.likeSection.label}</button>}
              </div>
              <p className={`text-xs ${c.cover.state === 'SHORT' ? 'font-semibold text-rose-700' : 'text-slate-600'}`}>Indent {c.cover.indentNo ?? ''}: {c.cover.text}</p>

              {c.suggestions.length > 0 && (
                <div className="text-xs">
                  <b>Mark from the drawing record:</b>{' '}
                  {c.suggestions.map((s) => (
                    <button key={`${s.drawingNo}${s.markNo}`} type="button" disabled={ro} className={`mb-1 mr-1 rounded border px-2 py-0.5 ${s.markNo === c.suggested ? 'border-green-600 bg-green-50 font-semibold' : ''}`} title={s.why} onClick={() => { setField('markNo', s.markNo ?? ''); setField('drawingNo', s.drawingNo); }}>
                      {s.markNo} · {s.section} {s.lengthMm} mm × {s.qtyPerSet ?? '–'}/set ({s.why})
                    </button>
                  ))}
                </div>
              )}

              <form ref={formRef} className="grid gap-2" onSubmit={(e) => e.preventDefault()} onChange={() => setPreview(null)}>
                <fieldset disabled={ro} className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  <label className="text-xs">Mark<input name="markNo" defaultValue={c.line.markNo ?? c.suggested ?? ''} className={inp} /></label>
                  <label className="text-xs">Drawing no.<input name="drawingNo" defaultValue={c.line.drawingNo ?? ''} className={inp} /></label>
                  <label className="text-xs">Section<input name="sectionKey" list={`secs-${pieceId}`} defaultValue={c.line.sectionKey ?? ''} className={inp} /></label>
                  <label className="text-xs">Cut length mm<input name="lengthMm" type="number" defaultValue={c.line.lengthMm ?? ''} className={inp} /></label>
                  <label className="text-xs">Qty per set<input name="qtyPerSet" type="number" step="any" defaultValue={c.line.qtyPerSet ?? ''} className={inp} /></label>
                  <label className="text-xs">Sets<input name="sets" type="number" step="any" defaultValue={c.line.sets ?? ''} className={inp} /></label>
                  <label className="text-xs">kg/m (override needs the reason)<input name="kgPerM" type="number" step="any" defaultValue={c.line.kgPerM ?? ''} className={inp} /></label>
                  <datalist id={`secs-${pieceId}`}>{c.sections.map((s) => <option key={s.key} value={s.key}>{s.label} · {s.kgPerM} kg/m</option>)}</datalist>
                </fieldset>
                <fieldset disabled={ro} className="grid gap-2 sm:grid-cols-2">
                  <label className="text-xs">Reason (required – what was wrong, where the right value comes from)<input name="reason" required className={inp} placeholder="e.g. Lanarsy mail 21-11: HT-014 is FL 45X5" /></label>
                  <label className="text-xs">Reference document (optional)<input name="refDoc" type="file" className="block w-full text-xs" /></label>
                </fieldset>
                {!ro && (
                  <div className="flex flex-wrap gap-2">
                    <button type="button" className="h-8 rounded bg-slate-700 px-3 text-xs font-semibold text-white" disabled={busy} onClick={() => void doPreview('FIX')}>Check the fix</button>
                    {preview && !preview.errors.length && <button type="button" className="h-8 rounded bg-green-700 px-3 text-xs font-semibold text-white" disabled={busy} onClick={() => void save()}>Save {mode === 'BOM_RIGHT' ? '– update drawing record' : mode === 'DRAWING_RIGHT' ? '– update BOM' : 'fix'}{pick.size ? ` + ${pick.size} similar` : ''} (logged)</button>}
                  </div>
                )}
              </form>

              {preview && (
                <div className="rounded border p-2 text-xs">
                  {preview.errors.length > 0 && <p className="text-rose-700">{preview.errors.join(' ')}</p>}
                  <p><b>This line:</b> {chg(preview.changes)}</p>
                  {preview.similar.length > 0 && (
                    <>
                      <p className="mt-1 font-semibold">Apply to {preview.similar.length} similar line(s) – tick to include:</p>
                      <button type="button" className="mb-1 rounded border px-2 py-0.5" onClick={() => setPick(new Set(preview.similar.map((s) => s.pieceId)))}>Tick all {preview.similar.length}</button>
                      {preview.similar.map((s) => (
                        <label key={s.pieceId} className="block">
                          <input type="checkbox" checked={pick.has(s.pieceId)} onChange={(e) => { const n = new Set(pick); if (e.target.checked) n.add(s.pieceId); else n.delete(s.pieceId); setPick(n); }} /> {s.markNo}: {chg(s.changes)}
                        </label>
                      ))}
                    </>
                  )}
                </div>
              )}

              {result && (
                <div className="rounded border border-green-300 bg-green-50 p-2 text-xs">
                  <p className="font-semibold">{result.message}</p>
                  {result.lines.map((l) => <p key={l.markNo}><b>{l.markNo}</b>: {l.state} · {l.cover} · auto rules: {l.auto}</p>)}
                </div>
              )}

              {(c.history.length > 0 || c.drawingHistory.length > 0) && (
                <details className="text-xs">
                  <summary className="cursor-pointer font-semibold">History ({c.history.length + c.drawingHistory.length})</summary>
                  {c.history.map((h, i) => <p key={`h${i}`}>{h.at.slice(0, 10)} · {h.by} · {h.kind === 'FIX' ? 'Fix' : h.kind === 'BOM_RIGHT' ? 'BOM is right' : 'Drawing is right'}: {h.text || '–'} – {h.reason}{h.refDoc ? ` · ref ${h.refDoc}` : ''}</p>)}
                  {c.drawingHistory.map((h, i) => <p key={`d${i}`}>{h.at.slice(0, 10)} · {h.by} · drawing record {h.text} – {h.reason}</p>)}
                </details>
              )}
            </>
          )}
        </div>
      </dialog>
    </>
  );
}
