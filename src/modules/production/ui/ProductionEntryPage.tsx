'use client';

import { useCallback, useEffect, useState } from 'react';
import { can } from '@/lib/auth/permissions';
import { entryLinesAction, entryMachinesAction, machineLinesAction, saveEntryAction, saveOtherAction } from '@/app/actions/dailyPlan';
import { recordCardOffcutAction } from '@/app/actions/outsideJob';
import type { EntryLine, EntryMachine } from '../dailyPlanTypes';
import { PartMark } from '@/modules/assembly/ui/PartMark';

// Production Entry (factory phone, Puja build guide 01-12-2026 step 6): choose the machine (or type /
// scan the card no.), type the quantity made against a card line; it saves by itself when you leave
// the field (server time, machine, operation, user). No Save button. Every entry is a new row;
// a correction is a negative quantity with a remark. Only "Other (not planned)" without a card.
// QR on the production card: /production/daily?card=PC-..&line=<card line> opens every stage of that
// line (its machine shown), the stage with pieces ready pre-filled with the ready quantity.

const OPS = ['CROPPING', 'SHEARING', 'PUNCHING', 'NOTCHING', 'BENDING', 'WELDING', 'NUMBERING', 'THREADING', 'DRILLING', 'ANNEALING', 'OTHER'];
const field = 'block h-12 w-full rounded-lg border border-slate-300 bg-white px-3 text-base focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-200';
const tm = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) : '');

type Status = { state: 'saving' | 'saved' | 'error'; text: string; warn?: string[] };

export function ProductionEntryPage({ role }: { role: string }) {
  const canEdit = can(role, 'production.edit');
  const [machines, setMachines] = useState<EntryMachine[]>([]);
  const [machineId, setMachineId] = useState('');
  useEffect(() => {
    try {
      const m = localStorage.getItem('entry.machine');
      if (m) setMachineId(m);
    } catch {
      /* private mode */
    }
  }, []);
  const [cardQ, setCardQ] = useState('');
  const [lines, setLines] = useState<EntryLine[]>([]);
  const [val, setVal] = useState<Record<string, string>>({});
  const [remark, setRemark] = useState<Record<string, string>>({});
  const [st, setSt] = useState<Record<string, Status>>({});
  const [err, setErr] = useState<string | null>(null);
  const [other, setOther] = useState({ open: false, operation: '', sectionKey: '', lengthMm: '', pieces: '', remark: '' });
  const [otherMsg, setOtherMsg] = useState<string | null>(null);
  const [off, setOff] = useState<Record<number, { pieces: string; lengthMm: string; msg?: string }>>({});
  // QR / link: ?card=PC-..&line=123 (card line) or ?card=PC-.. (whole card).
  const [qr, setQr] = useState<{ card: string | null; line: number | null } | null>(null);
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    const card = p.get('card');
    const line = Number(p.get('line')) || null;
    if (card || line) {
      setQr({ card, line });
      if (card) setCardQ(card.toUpperCase());
    }
  }, []);

  useEffect(() => void entryMachinesAction().then((r) => (r.success ? setMachines(r.data) : setErr(r.error))), []);
  const load = useCallback(() => {
    // QR of a card line, or a card no. without a machine: every stage of the line / card (any machine).
    if (qr?.line || (!machineId && cardQ.trim().length >= 6)) {
      void entryLinesAction({ cardLineId: qr?.line ?? null, cardNo: qr?.line ? null : cardQ }).then((r) => {
        if (!r.success) return setErr(r.error);
        setLines(r.data);
        // Pre-fill the stage that has pieces ready (first in the route) with the ready quantity.
        const next = r.data.find((l) => l.ready > 0);
        if (next && qr?.line) setVal((v) => (v[`${next.cardLineId}|${next.operation}`] ? v : { ...v, [`${next.cardLineId}|${next.operation}`]: String(next.ready) }));
      });
      return;
    }
    if (!machineId) return setLines([]);
    void machineLinesAction(machineId, cardQ).then((r) => (r.success ? setLines(r.data) : setErr(r.error)));
  }, [machineId, cardQ, qr]);
  useEffect(load, [load]);
  const pick = (id: string) => {
    setMachineId(id);
    try {
      localStorage.setItem('entry.machine', id);
    } catch {
      /* private mode */
    }
  };
  const machine = machines.find((m) => String(m.id) === machineId);

  const key = (l: EntryLine) => `${l.cardLineId}|${l.operation}`;
  const save = async (l: EntryLine) => {
    const k = key(l);
    const raw = (val[k] ?? '').trim();
    if (!raw) return;
    const qty = Number(raw);
    if (!Number.isInteger(qty) || qty === 0) return setSt((s) => ({ ...s, [k]: { state: 'error', text: 'Whole number (negative only to correct, with remark)' } }));
    if (qty < 0 && !(remark[k] ?? '').trim()) return setSt((s) => ({ ...s, [k]: { state: 'error', text: 'Correction: type a remark first' } }));
    setSt((s) => ({ ...s, [k]: { state: 'saving', text: 'saving…' } }));
    const mId = qr?.line || !machineId ? (l.machineId ?? machineId) : machineId;
    if (!mId) return setSt((s) => ({ ...s, [k]: { state: 'error', text: 'No machine on this stage – choose your machine' } }));
    const r = await saveEntryAction({ cardLineId: l.cardLineId, operation: l.operation, machineId: mId, qty, remark: remark[k] ?? '', device: navigator.userAgent });
    if (!r.success) return setSt((s) => ({ ...s, [k]: { state: 'error', text: r.error } }));
    setVal((v) => ({ ...v, [k]: '' }));
    setRemark((v) => ({ ...v, [k]: '' }));
    setSt((s) => ({ ...s, [k]: { state: 'saved', text: `saved ${tm(r.data.savedAt)} · made ${r.data.made}`, warn: r.data.warnings } }));
    setLines((ls) => ls.map((x) => (key(x) === k ? { ...x, made: r.data.made, balance: r.data.balance, lastAt: r.data.savedAt, status: r.data.lineStatus, ready: Math.max(0, x.ready - qty) } : x)));
    // The next stage of the same line now has these pieces ready.
    if (qr?.line) load();
  };

  // Offcut / short end at cutting: square bar -> keyway bin (G.M. Dalui, never scrap); others -> store offcut or scrap.
  const saveOffcut = async (l: EntryLine) => {
    const o = off[l.cardLineId];
    if (!o?.pieces || !o.lengthMm) return;
    const r = await recordCardOffcutAction({ cardLineId: l.cardLineId, pieces: o.pieces, lengthMm: o.lengthMm });
    setOff((s) => ({ ...s, [l.cardLineId]: r.success ? { pieces: '', lengthMm: '', msg: r.data.text } : { ...o, msg: r.error } }));
  };

  const saveOther = async () => {
    setOtherMsg(null);
    const r = await saveOtherAction({ machineId, operation: other.operation || machine?.operation, sectionKey: other.sectionKey, lengthMm: other.lengthMm, pieces: other.pieces, remark: other.remark, device: navigator.userAgent });
    if (!r.success) return setOtherMsg(r.error);
    setOtherMsg(`Saved ${tm(r.data.savedAt)} – flagged to Puja (not planned).`);
    setOther({ open: false, operation: '', sectionKey: '', lengthMm: '', pieces: '', remark: '' });
  };

  return (
    <div className="mx-auto max-w-xl space-y-3 p-3 text-slate-900">
      <div className="flex items-center gap-2">
        <h1 className="mr-auto text-xl font-bold">Production Entry</h1>
        <a className="text-sm text-blue-700 underline" href="/production/plan">Daily Plan</a>
      </div>
      {err && <div className="rounded bg-red-50 p-2 text-sm text-red-800">{err}</div>}

      <label className="block text-sm font-semibold text-slate-700">Machine</label>
      <select className={field} value={machineId} onChange={(e) => pick(e.target.value)}>
        <option value="">Choose your machine</option>
        {machines.map((m) => (
          <option key={m.id} value={m.id}>
            {m.code} – {m.opLabel}{m.openLines ? ` (${m.openLines} card op.)` : ''}
          </option>
        ))}
      </select>
      <input className={field} placeholder="Card no. (type or scan) – optional" value={cardQ} onChange={(e) => setCardQ(e.target.value.toUpperCase())} />

      {qr?.line && (
        <div className="rounded bg-blue-50 p-2 text-sm text-blue-900">
          Scanned card {qr.card ?? ''} line #{qr.line}: every stage of this mark is listed; the stage with pieces ready is pre-filled – check the quantity and tap outside the box to save.{' '}
          <a className="underline" href="/production/daily">Clear</a>
        </div>
      )}
      {machine && lines.length === 0 && <p className="rounded bg-slate-50 p-3 text-sm text-slate-600">No released card for {machine.code}. Only “Other (not planned)” work can be entered, with a remark.</p>}

      {lines.map((l) => {
        const k = key(l);
        const s = st[k];
        return (
          <div key={k} className={`rounded-lg border p-3 ${l.status === 'CLOSED' ? 'border-green-300 bg-green-50' : 'border-slate-200 bg-white'}`}>
            <div className="flex items-baseline justify-between gap-2">
              <b className="text-base"><PartMark markNo={l.markNo} partNo={l.partNo} /></b>
              <span className="text-xs text-slate-500">{l.cardNo}</span>
            </div>
            <div className="text-sm text-slate-700">
              {l.sectionLabel} · cut <b>{l.cutLengthMm} mm</b> · {l.opLabel}{(qr?.line || !machineId) && l.machineCode ? ` @ ${l.machineCode}` : ''} · {l.poNumber}
              {l.priority && l.priority !== 'NORMAL' && <span className={`ml-1 rounded px-1 text-xs font-semibold ${l.priority === 'HIGH' ? 'bg-red-100 text-red-800' : 'bg-slate-100 text-slate-600'}`}>{l.priority === 'HIGH' ? 'High' : 'Low'}</span>}
              {l.partCode && <> · {l.partCode}</>}
              {l.partDrawingFileId && <> · <a className="text-blue-700 underline" href={`/api/drawings/open?id=${l.partDrawingFileId}`} target="_blank" rel="noreferrer">drawing</a></>}
            </div>
            <div className="mt-1 grid grid-cols-3 gap-1 text-center text-sm">
              <div className="rounded bg-slate-100 p-1">Planned<br /><b>{l.plannedPcs}</b></div>
              <div className="rounded bg-slate-100 p-1">Made<br /><b>{l.made}</b></div>
              <div className={`rounded p-1 ${l.balance ? 'bg-amber-50' : 'bg-green-100'}`}>Balance<br /><b>{l.balance}</b></div>
            </div>
            {l.prevOp && (
              <div className={`mt-1 text-xs ${l.ready > 0 || l.balance === 0 ? 'text-slate-500' : 'font-semibold text-amber-700'}`}>
                Previous: {l.prevOp} {l.prevMade} · ready here <b>{l.ready}</b>{l.ready === 0 && l.balance > 0 ? ' – waiting for the previous stage' : ''}
              </div>
            )}
            {l.outside && (
              <div className="mt-1 rounded bg-violet-50 p-1 text-xs font-semibold text-violet-900">
                {l.isCut
                  ? `After cutting → ${l.outside.label} outside (${l.outside.cards.join(', ') || 'card at release'})`
                  : `${l.outside.label} outside: ${l.outside.cleared} piece(s) back + “${l.outside.checkLabel}” – only these can be entered here`}
              </div>
            )}
            {canEdit && (
              <div className="mt-2 grid grid-cols-[1fr_1.4fr] gap-2">
                <input className={field} inputMode="numeric" placeholder="Qty made now" value={val[k] ?? ''} onChange={(e) => setVal((v) => ({ ...v, [k]: e.target.value.replace(/[^\d-]/g, '') }))} onBlur={() => void save(l)} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
                <input className={field} placeholder="Remark (for correction)" value={remark[k] ?? ''} onChange={(e) => setRemark((v) => ({ ...v, [k]: e.target.value }))} />
              </div>
            )}
            {canEdit && l.isCut && (
              <div className="mt-2 grid grid-cols-[1fr_1fr_auto] gap-2">
                <input className={field} inputMode="numeric" placeholder="Offcut / short end pcs" value={off[l.cardLineId]?.pieces ?? ''} onChange={(e) => setOff((o) => ({ ...o, [l.cardLineId]: { ...o[l.cardLineId], lengthMm: o[l.cardLineId]?.lengthMm ?? '', pieces: e.target.value.replace(/\D/g, '') } }))} />
                <input className={field} inputMode="numeric" placeholder="Length mm" value={off[l.cardLineId]?.lengthMm ?? ''} onChange={(e) => setOff((o) => ({ ...o, [l.cardLineId]: { ...o[l.cardLineId], pieces: o[l.cardLineId]?.pieces ?? '', lengthMm: e.target.value.replace(/\D/g, '') } }))} />
                <button className="h-12 rounded-lg bg-slate-700 px-3 text-sm font-semibold text-white" onClick={() => void saveOffcut(l)}>Offcut</button>
                {off[l.cardLineId]?.msg && <div className="col-span-3 text-xs font-semibold text-violet-900">{off[l.cardLineId]?.msg}</div>}
              </div>
            )}
            <div className="mt-1 text-xs">
              {s ? <span className={s.state === 'error' ? 'text-red-700' : s.state === 'saving' ? 'text-slate-500' : 'text-green-700'}>{s.text}</span> : l.lastAt && <span className="text-slate-500">last entry {tm(l.lastAt)}</span>}
              {s?.warn?.map((w, i) => <div key={i} className="font-semibold text-amber-700">⚠ {w}</div>)}
            </div>
          </div>
        );
      })}

      {canEdit && machine && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-3">
          {!other.open ? (
            <button className="h-12 w-full rounded-lg bg-white text-base font-semibold text-amber-800" onClick={() => setOther((o) => ({ ...o, open: true, operation: machine.operation }))}>Other (not planned) …</button>
          ) : (
            <div className="space-y-2">
              <b>Other (not planned) – flagged to Puja</b>
              <select className={field} value={other.operation} onChange={(e) => setOther((o) => ({ ...o, operation: e.target.value }))}>
                {OPS.map((o) => <option key={o} value={o}>{o}</option>)}
              </select>
              <input className={field} placeholder="Section (optional)" value={other.sectionKey} onChange={(e) => setOther((o) => ({ ...o, sectionKey: e.target.value }))} />
              <input className={field} inputMode="numeric" placeholder="Length mm (optional)" value={other.lengthMm} onChange={(e) => setOther((o) => ({ ...o, lengthMm: e.target.value.replace(/\D/g, '') }))} />
              <input className={field} inputMode="numeric" placeholder="Pieces" value={other.pieces} onChange={(e) => setOther((o) => ({ ...o, pieces: e.target.value.replace(/\D/g, '') }))} />
              <input className={field} placeholder="Remark (mandatory)" value={other.remark} onChange={(e) => setOther((o) => ({ ...o, remark: e.target.value }))} />
              <div className="grid grid-cols-2 gap-2">
                <button className="h-12 rounded-lg bg-slate-200 font-semibold" onClick={() => setOther((o) => ({ ...o, open: false }))}>Cancel</button>
                <button className="h-12 rounded-lg bg-amber-600 font-semibold text-white" onClick={saveOther}>Record</button>
              </div>
            </div>
          )}
          {otherMsg && <div className="mt-1 text-sm">{otherMsg}</div>}
        </div>
      )}
      <p className="text-xs text-slate-500">
        Earlier daily entries (before 01-12-2026): <a className="underline" href="/production/daily/old">old entry list</a>.
      </p>
    </div>
  );
}
