'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { addKantaSlipAction, confirmKantaSlipAction, kantaMovementAction, kantaRecordsAction, linkKantaRecordAction } from '@/app/actions/kantaSlips';
import { isKantaStage, kantaBrief, kantaFill, kantaText, SLIP_KIND_LABEL, type KantaFillFields, type KantaStage, type SlipKind, type SlipRefKind } from '@/lib/factory/kantaSlip';
import type { MovementView, SlipView } from '@/modules/factory/server/kantaSlips';
import { Modal } from '@/components/Modal';

/** New movement key for a vehicle movement (one per entry form). */
export const newMoveKey = () => `mv:${(typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}${Math.random()}`).replace(/[^A-Za-z0-9]/g, '').slice(0, 24)}`;

const field = 'h-8 rounded border border-slate-300 bg-white px-2 text-xs';
const kg = (n: number | null | undefined) => (n === null || n === undefined ? '–' : `${n.toLocaleString('en-IN')} kg`);

/**
 * "Kanta slips (empty / loaded)" (Puja 09-12-2026): attach the weighbridge slip of the vehicle WITHOUT load and WITH
 * load (photo / PDF, either first). The app reads each once (AI, cached per file) and fills slip no., vehicle, weight and
 * date; the user checks against the slip and confirms. Net = loaded − empty (a printed net that differs is flagged).
 * The same box is used at every stage where material moves by vehicle.
 */
export function KantaSlips({ stage, moveKey, canEdit = true, onChange, title = 'Kanta slips (empty / loaded vehicle)' }: { stage: KantaStage; moveKey: string; canEdit?: boolean; onChange?: (mv: MovementView) => void; title?: string }) {
  const [mv, setMv] = useState<MovementView | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const update = useCallback((m: MovementView) => {
    setMv(m);
    onChangeRef.current?.(m);
  }, []);
  useEffect(() => {
    void kantaMovementAction(moveKey).then((r) => r.success && update(r.data));
  }, [moveKey, update]);
  const slipOf = (k: SlipKind) => mv?.slips.find((s) => s.kind === k && !s.confirmed) ?? mv?.slips.find((s) => s.kind === k) ?? null;
  const net = mv?.net;
  return (
    <div className="rounded-lg border border-slate-300 bg-slate-50 p-2 text-xs">
      <div className="mb-1 flex flex-wrap items-center gap-2">
        <b className="text-sm">{title}</b>
        {net?.state === 'COMPLETE' ? (
          <span className="rounded bg-green-100 px-2 py-0.5 font-semibold text-green-800">Net {kg(net.netKg)} (loaded {kg(net.loadedKg)} − empty {kg(net.emptyKg)})</span>
        ) : (
          <span className="rounded bg-amber-100 px-2 py-0.5 font-semibold text-amber-900">Slip pending{net?.missing.length ? ` – ${net.missing.join(', ')}` : ''}</span>
        )}
        {net?.printedDiffers && <span className="rounded bg-rose-100 px-2 py-0.5 text-rose-800">Net printed on the slip {kg(net.printedNetKg)} differs by {kg(net.printedDiffKg)} – check</span>}
        {net?.vehicleDiffers && <span className="rounded bg-rose-100 px-2 py-0.5 text-rose-800">Different vehicle nos. on the slips: {net.vehicleNos.join(' / ')}</span>}
      </div>
      <div className="grid gap-2 md:grid-cols-2">
        {(['EMPTY', 'LOADED'] as const).map((k) => (
          <SlipSlot key={k} kind={k} stage={stage} moveKey={moveKey} slip={slipOf(k)} canEdit={canEdit} onDone={(m, text) => (update(m), setMsg(text ? { ok: true, text } : null))} onError={(text) => setMsg({ ok: false, text })} />
        ))}
      </div>
      {msg && <p className={`mt-1 ${msg.ok ? 'text-green-700' : 'text-rose-700'}`}>{msg.text}</p>}
    </div>
  );
}

/**
 * For plain server forms: the slip box + a hidden "moveKey" input (the action links the slips to the saved record).
 * When both slips are confirmed the net kg is put into the form field `netField` (yellow – check it) and the vehicle
 * into `vehicleField` when empty; `noteField` gets "Kanta net … kg (slip …)" added.
 */
export function KantaSlipsFormField({ stage, formId, netField, vehicleField, noteField, slipNoField, canEdit = true, title }: { stage: KantaStage; formId: string; netField?: string; vehicleField?: string; noteField?: string; slipNoField?: string; canEdit?: boolean; title?: string }) {
  const [moveKey] = useState(() => newMoveKey());
  const onChange = (m: MovementView) => fillFormFromKanta(formId, m, { netField, vehicleField, noteField, slipNoField });
  return (
    <>
      <input type="hidden" name="moveKey" value={moveKey} form={formId} />
      <KantaSlips stage={stage} moveKey={moveKey} canEdit={canEdit} onChange={onChange} title={title} />
    </>
  );
}

export interface KantaFormFields {
  netField?: string;
  vehicleField?: string;
  noteField?: string;
  slipNoField?: string;
}

/**
 * Put a complete movement into a plain form's fields (yellow – check it): weight = net, vehicle / slip no. when empty,
 * "Kanta net … kg (…)" into the notes (kantaFill). Nothing happens while the slips are not complete.
 */
export function fillFormFromKanta(formId: string, m: MovementView, f: KantaFormFields) {
  const form = document.getElementById(formId) as HTMLFormElement | null;
  if (!form) return;
  const el = (name: string | undefined) => {
    const e = name ? form.elements.namedItem(name) : null;
    return e instanceof HTMLInputElement || e instanceof HTMLTextAreaElement ? e : null;
  };
  const els = { net: el(f.netField), vehicle: el(f.vehicleField), note: el(f.noteField), slipNo: el(f.slipNoField) };
  const cur: KantaFillFields = {};
  for (const k of Object.keys(els) as (keyof typeof els)[]) if (els[k]) cur[k] = els[k]!.value;
  const next = kantaFill(m.net, cur);
  if (!next) return;
  for (const k of Object.keys(next) as (keyof typeof els)[]) {
    const e = els[k];
    const v = next[k];
    if (!e || v === undefined || v === e.value) continue;
    e.value = v;
    e.style.background = '#fef9c3';
    e.title = 'Filled from the kanta slips – check it';
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Rule 218 (Puja 10-12-2026): "in the pictures and notes section add the kanta weight slip" on every screen with photos /
// notes. A saved record (list row, record page) gets the same box: "+ kanta slip" files the slips under a new movement
// and links it to the record at once (weighbridge_slip_refs, ref kind per record table); the record's slips show next to
// its photos wherever it is listed. Loads are batched per ref kind (one call for a whole list).

type Waiter = { ids: Set<number>; done: ((m: Record<number, MovementView[]>) => void)[] };
const pendingLoads = new Map<SlipRefKind, Waiter>();
/** Movements of one record; calls made in the same moment (a list of rows) go to the server as one batch. */
export function loadRecordMovements(refKind: SlipRefKind, refId: number): Promise<MovementView[]> {
  return new Promise((resolve) => {
    let w = pendingLoads.get(refKind);
    if (!w) {
      const batch: Waiter = { ids: new Set(), done: [] };
      w = batch;
      pendingLoads.set(refKind, batch);
      setTimeout(() => {
        pendingLoads.delete(refKind);
        void kantaRecordsAction(refKind, [...batch.ids]).then((r) => batch.done.forEach((d) => d(r.success ? r.data : {})));
      }, 25);
    }
    w.ids.add(refId);
    w.done.push((d) => resolve(d[refId] ?? []));
  });
}

/** One movement as a chip: net (green) / slip pending (amber) + links to the empty / loaded slip files. */
export function KantaMoveChip({ m }: { m: MovementView }) {
  const done = m.net.state === 'COMPLETE';
  const file = (k: SlipKind) => m.slips.find((s) => s.kind === k && s.confirmed) ?? m.slips.find((s) => s.kind === k) ?? null;
  return (
    <span className={`inline-flex flex-wrap items-center gap-1 rounded px-1.5 py-0.5 ${done ? 'bg-green-50 text-green-800' : 'bg-amber-50 text-amber-900'}`} title={kantaText(m.net)}>
      <b>Kanta</b> {kantaBrief(m.net)}
      {(['EMPTY', 'LOADED'] as const).map((k) => {
        const s = file(k);
        return s?.url ? (
          <a key={k} className="text-blue-700 underline" href={s.url} target="_blank" rel="noreferrer">
            {k === 'EMPTY' ? 'empty slip' : 'loaded slip'}
          </a>
        ) : null;
      })}
    </span>
  );
}

/**
 * The slip box of a saved record: its linked movements (complete / replace / confirm), or a new one that is linked to the
 * record with the first slip. `fill` puts the net into the record page's form (as KantaSlipsFormField) after an upload /
 * confirm – never on opening the page.
 */
export function KantaRecordBox({ stage, refKind, refId, canEdit = true, fill, onChange }: { stage: KantaStage; refKind: SlipRefKind; refId: number; canEdit?: boolean; fill?: KantaFormFields & { formId: string }; onChange?: (moves: MovementView[]) => void }) {
  const [moves, setMoves] = useState<MovementView[] | null>(null);
  const [fresh, setFresh] = useState<string[]>([]);
  const [err, setErr] = useState('');
  const linked = useRef(new Set<string>());
  const seen = useRef(new Set<string>());
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const load = useCallback(() => {
    void loadRecordMovements(refKind, refId).then((ms) => {
      ms.forEach((m) => linked.current.add(m.moveKey));
      setMoves(ms);
      onChangeRef.current?.(ms);
      if (!ms.length && canEdit) setFresh((f) => (f.length ? f : [newMoveKey()]));
    });
  }, [refKind, refId, canEdit]);
  useEffect(load, [load]);
  const onMove = async (m: MovementView) => {
    const first = !seen.current.has(m.moveKey);
    seen.current.add(m.moveKey);
    if (fill && !first) fillFormFromKanta(fill.formId, m, fill);
    if (!m.slips.length || linked.current.has(m.moveKey)) return;
    linked.current.add(m.moveKey);
    const r = await linkKantaRecordAction(stage, m.moveKey, refKind, refId);
    if (!r.success) {
      linked.current.delete(m.moveKey);
      return setErr(r.error);
    }
    setErr('');
    onChangeRef.current?.(r.data);
  };
  if (moves === null) return <p className="text-xs text-slate-500">Loading kanta slips…</p>;
  const stageOf = (m: MovementView): KantaStage => {
    const st = m.slips[0]?.stage;
    return isKantaStage(st) ? st : stage;
  };
  const boxes = [...moves.map((m) => ({ key: m.moveKey, stage: stageOf(m) })), ...fresh.filter((k) => !moves.some((m) => m.moveKey === k)).map((k) => ({ key: k, stage }))];
  return (
    <div className="flex flex-col gap-1 text-xs">
      {!boxes.length && <p className="text-slate-500">No kanta slip attached.</p>}
      {boxes.map((b, i) => (
        <KantaSlips key={b.key} stage={b.stage} moveKey={b.key} canEdit={canEdit} onChange={(m) => void onMove(m)} title={boxes.length > 1 ? `Kanta slips – vehicle ${i + 1} (empty / loaded)` : undefined} />
      ))}
      {canEdit && boxes.length > 0 && (
        <button type="button" className="self-start text-blue-700 underline" onClick={() => setFresh((f) => [...f, newMoveKey()])}>
          + slips of another vehicle
        </button>
      )}
      {err && <p className="text-rose-700">{err}</p>}
    </div>
  );
}

/**
 * List cell (next to a row's photos / copies): the record's kanta slips as chips, and "+ kanta slip" opening the slip
 * box for that record (rule 218). Read-only users see the chips only.
 */
export function KantaRecordCell({ stage, refKind, refId, canEdit = false, title = 'Kanta slips (empty / loaded vehicle)' }: { stage: KantaStage; refKind: SlipRefKind; refId: number; canEdit?: boolean; title?: string }) {
  const [moves, setMoves] = useState<MovementView[] | null>(null);
  const [open, setOpen] = useState(false);
  const load = useCallback(() => void loadRecordMovements(refKind, refId).then(setMoves), [refKind, refId]);
  useEffect(load, [load]);
  return (
    <span className="inline-flex flex-wrap items-center gap-1 text-xs" onClick={(e) => e.stopPropagation()}>
      {(moves ?? []).map((m) => (
        <KantaMoveChip key={m.moveKey} m={m} />
      ))}
      {canEdit ? (
        <button type="button" className="text-blue-700 underline" onClick={() => setOpen(true)}>
          {moves?.length ? 'kanta slips' : '+ kanta slip'}
        </button>
      ) : moves && !moves.length ? (
        <span className="text-slate-400">–</span>
      ) : null}
      {open && (
        <Modal
          title={title}
          wide
          onClose={() => {
            setOpen(false);
            load();
          }}
        >
          <KantaRecordBox stage={stage} refKind={refKind} refId={refId} canEdit={canEdit} onChange={(ms) => setMoves(ms)} />
        </Modal>
      )}
    </span>
  );
}

function SlipSlot({ kind, stage, moveKey, slip, canEdit, onDone, onError }: { kind: SlipKind; stage: KantaStage; moveKey: string; slip: SlipView | null; canEdit: boolean; onDone: (m: MovementView, text?: string) => void; onError: (t: string) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [f, setF] = useState({ weightKg: '', printedNetKg: '', slipNo: '', vehicleNo: '', slipTime: '' });
  useEffect(() => {
    setF({
      weightKg: slip?.weightKg != null ? String(slip.weightKg) : '',
      printedNetKg: slip?.printedNetKg != null ? String(slip.printedNetKg) : '',
      slipNo: slip?.slipNo ?? '',
      vehicleNo: slip?.vehicleNo ?? '',
      slipTime: slip?.slipTime ? new Date(new Date(slip.slipTime).getTime() + 5.5 * 3600_000).toISOString().slice(0, 16) : '',
    });
  }, [slip]);
  const upload = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    setBusy(true);
    const fd = new FormData();
    fd.set('moveKey', moveKey);
    fd.set('stage', stage);
    fd.set('kind', kind);
    fd.set('file', file);
    const r = await addKantaSlipAction(fd);
    setBusy(false);
    if (input.current) input.current.value = '';
    if (!r.success) return onError(r.error);
    onDone(r.data.movement, r.data.message);
  };
  const confirm = async () => {
    if (!slip) return;
    setBusy(true);
    const r = await confirmKantaSlipAction(stage, slip.id, f);
    setBusy(false);
    if (!r.success) return onError(r.error);
    onDone(r.data, `${kind === 'EMPTY' ? 'Empty' : 'Loaded'} vehicle slip confirmed.`);
  };
  const read = slip && !slip.confirmed;
  return (
    <div className={`rounded border bg-white p-2 ${slip?.confirmed ? 'border-green-300' : 'border-slate-200'}`}>
      <div className="mb-1 flex flex-wrap items-center gap-2">
        <b>{SLIP_KIND_LABEL[kind]}</b>
        {slip?.confirmed && <span className="text-green-700">✓ {kg(slip.weightKg)}{slip.slipNo ? ` · slip ${slip.slipNo}` : ''} · confirmed by {slip.confirmedBy}</span>}
        {slip?.url && <a href={slip.url} target="_blank" rel="noreferrer" className="text-blue-700 underline">{slip.fileName}</a>}
        {canEdit && (
          <button type="button" disabled={busy} onClick={() => input.current?.click()} className="ml-auto h-7 rounded bg-blue-600 px-2 font-semibold text-white disabled:opacity-60">
            {busy ? 'Reading…' : slip ? 'Replace slip' : 'Attach slip'}
          </button>
        )}
        <input ref={input} type="file" accept="image/*,application/pdf" capture="environment" hidden onChange={(e) => void upload(e.target.files)} />
      </div>
      {read && (
        <>
          <p className="mb-1 text-slate-600">Read from the slip: {slip.aiSummary}. Check against the slip, correct, then confirm.</p>
          <div className="flex flex-wrap gap-1">
            <input className={`${field} w-28`} placeholder={kind === 'EMPTY' ? 'Empty kg (tare)' : 'Loaded kg (gross)'} inputMode="decimal" value={f.weightKg} onChange={(e) => setF({ ...f, weightKg: e.target.value })} />
            <input className={`${field} w-24`} placeholder="Slip no." value={f.slipNo} onChange={(e) => setF({ ...f, slipNo: e.target.value })} />
            <input className={`${field} w-28`} placeholder="Vehicle no." value={f.vehicleNo} onChange={(e) => setF({ ...f, vehicleNo: e.target.value })} />
            <input className={`${field} w-40`} type="datetime-local" value={f.slipTime} onChange={(e) => setF({ ...f, slipTime: e.target.value })} />
            <input className={`${field} w-28`} placeholder="Net on slip (if any)" inputMode="decimal" value={f.printedNetKg} onChange={(e) => setF({ ...f, printedNetKg: e.target.value })} />
            {canEdit && <button type="button" disabled={busy || !f.weightKg} onClick={() => void confirm()} className="h-8 rounded bg-green-700 px-2 font-semibold text-white disabled:opacity-50">Confirm</button>}
          </div>
        </>
      )}
      {!slip && <p className="text-slate-500">Not attached yet.</p>}
    </div>
  );
}
