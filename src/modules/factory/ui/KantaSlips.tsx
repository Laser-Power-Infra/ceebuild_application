'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { addKantaSlipAction, confirmKantaSlipAction, kantaMovementAction } from '@/app/actions/kantaSlips';
import { SLIP_KIND_LABEL, type KantaStage, type SlipKind } from '@/lib/factory/kantaSlip';
import type { MovementView, SlipView } from '@/modules/factory/server/kantaSlips';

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
export function KantaSlipsFormField({ stage, formId, netField, vehicleField, noteField, canEdit = true }: { stage: KantaStage; formId: string; netField?: string; vehicleField?: string; noteField?: string; canEdit?: boolean }) {
  const [moveKey] = useState(() => newMoveKey());
  const onChange = (m: MovementView) => {
    const form = document.getElementById(formId) as HTMLFormElement | null;
    if (!form || m.net.state !== 'COMPLETE' || m.net.netKg === null) return;
    const set = (name: string | undefined, v: (cur: string) => string) => {
      const el = name ? form.elements.namedItem(name) : null;
      if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return;
      const next = v(el.value);
      if (next === el.value) return;
      el.value = next;
      el.style.background = '#fef9c3';
      el.title = 'Filled from the kanta slips – check it';
    };
    set(netField, () => String(m.net.netKg));
    set(vehicleField, (cur) => cur || m.net.vehicleNos[0] || '');
    const note = `Kanta net ${m.net.netKg} kg (loaded ${m.net.loadedKg} − empty ${m.net.emptyKg}${m.net.slipNos.length ? `, slip ${m.net.slipNos.join(' / ')}` : ''})`;
    set(noteField, (cur) => (cur.includes('Kanta net') ? cur.replace(/Kanta net [^)]*\)/, note) : [cur, note].filter(Boolean).join(' · ')));
  };
  return (
    <>
      <input type="hidden" name="moveKey" value={moveKey} form={formId} />
      <KantaSlips stage={stage} moveKey={moveKey} canEdit={canEdit} onChange={onChange} />
    </>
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
