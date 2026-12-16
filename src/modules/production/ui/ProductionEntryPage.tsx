'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { BomChip } from '@/components/BomChip';
import { can } from '@/lib/auth/permissions';
import { EMPTY_LABOUR, LabourPicker, labourMissing, type LabourValue } from './LabourPicker';
import { attachEntryPhotoAction, entryLinesAction, entryMachinesAction, machineLinesAction, saveEntryAction, saveOtherAction, saveSplitAction } from '@/app/actions/dailyPlan';
import { dailyOptionsAction } from '@/app/actions/dailyProduction';
import { proposeSplit } from '@/lib/planning/entryDetails';
import { jobLabel, labourDiffers, labourPrefill } from '@/lib/planning/jobAllocation';
import { recordCardOffcutAction } from '@/app/actions/outsideJob';
import type { EntryLine, EntryMachine } from '../dailyPlanTypes';
import { PartMark } from '@/modules/assembly/ui/PartMark';
import { ApprovedDrawingCell } from '@/modules/drawingmap/ui/ApprovedDrawingCell';
import { KantaRecordCell, KantaSlips, newMoveKey } from '@/modules/factory/ui/KantaSlips';
import { kantaFill } from '@/lib/factory/kantaSlip';
import { worksOrderNo } from '@/lib/orders/worksOrder';

// Production Entry (factory phone, Puja build guide 01-12-2026 step 6): choose the machine (or type /
// scan the card no.), type the quantity made against a card line; it saves by itself when you leave
// the field (server time, machine, operation, user). No Save button. Every entry is a new row;
// a correction is a negative quantity with a remark. Only "Other (not planned)" without a card.
// QR on the production card: /production/daily?card=PC-..&line=<card line> opens every stage of that
// line (its machine shown), the stage with pieces ready pre-filled with the ready quantity.

const OPS = ['CROPPING', 'SHEARING', 'PUNCHING', 'NOTCHING', 'BENDING', 'WELDING', 'NUMBERING', 'THREADING', 'DRILLING', 'ANNEALING', 'OTHER'];
const field = 'block h-12 w-full rounded-lg border border-slate-300 bg-white px-3 text-base focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-200';
const tm = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) : '');

type Status = { state: 'saving' | 'saved' | 'error'; text: string; warn?: string[]; entryId?: number };
const istToday = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
type Head = { date: string; shift: string; operatorName: string; materialSource: string };
const lsGet = (k: string) => {
  try {
    return localStorage.getItem(k) ?? '';
  } catch {
    return '';
  }
};
const lsSet = (k: string, v: string) => {
  try {
    localStorage.setItem(k, v);
  } catch {
    /* private mode */
  }
};

export function ProductionEntryPage({ role, showOldEntries = true, manual = false }: { role: string; showOldEntries?: boolean; manual?: boolean }) {
  // Shop floor only (Production / Admin) – no production entry at office level (user 05-12-2026).
  const canEdit = can(role, 'productionEntry.edit');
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
  // Date (default today, back-entry allowed), shift, operator, material source: apply to every entry saved.
  const [head, setHead] = useState<Head>({ date: istToday(), shift: 'A', operatorName: '', materialSource: '' });
  useEffect(() => setHead((h) => ({ ...h, shift: lsGet('entry.shift') || 'A', operatorName: lsGet('entry.operator') })), []);
  const setH = (k: keyof Head, v: string) => {
    setHead((h) => ({ ...h, [k]: v }));
    if (k === 'shift') lsSet('entry.shift', v);
    if (k === 'operatorName') lsSet('entry.operator', v);
  };
  // In-house / contractor labour (user 05-12-2026): applies to every entry saved, remembered on the phone.
  const [labour, setLabourState] = useState<LabourValue>(EMPTY_LABOUR);
  useEffect(() => {
    const lb = lsGet('entry.labour');
    if (lb === 'INHOUSE' || lb === 'CONTRACTOR') setLabourState({ labourBy: lb, contractorPartyId: lsGet('entry.contractor') });
  }, []);
  const setLabour = (v: LabourValue) => {
    setLabourState(v);
    lsSet('entry.labour', v.labourBy);
    lsSet('entry.contractor', v.contractorPartyId);
  };
  // Job allocation of the card stage(s) listed (Puja 07-12-2026): pre-fill "Production done by" when the open stages
  // listed are all allocated the same way (a scanned line: its stage with pieces ready). Not remembered on the phone.
  const prefillFromCard = useCallback((ls: EntryLine[]) => {
    const allocs = ls.filter((l) => l.status !== 'CLOSED' && l.job).map((l) => labourPrefill(l.job)!);
    if (!allocs.length || allocs.some((a) => a.labourBy !== allocs[0].labourBy || a.contractorPartyId !== allocs[0].contractorPartyId)) return;
    setLabourState(allocs[0]);
  }, []);
  const [orders, setOrders] = useState<{ id: number; poNumber: string; client: string }[]>([]);
  useEffect(() => void dailyOptionsAction().then((r) => r.success && setOrders(r.data.orders)), []);
  const [split, setSplit] = useState<Record<string, { total: string; pcs: Record<number, string>; msg?: string; ok?: boolean }>>({});
  const [lines, setLines] = useState<EntryLine[]>([]);
  const [val, setVal] = useState<Record<string, string>>({});
  const [remark, setRemark] = useState<Record<string, string>>({});
  const [st, setSt] = useState<Record<string, Status>>({});
  const [err, setErr] = useState<string | null>(null);
  const [other, setOther] = useState({ open: false, operation: '', orderId: '', manualMarkNo: '', sectionKey: '', lengthMm: '', pieces: '', remark: '' });
  const [otherPhoto, setOtherPhoto] = useState<File | null>(null);
  // Rule 218 (Puja 10-12-2026): kanta slips next to the photo; net into the remark (check it). New key per record.
  const [otherMove, setOtherMove] = useState(() => newMoveKey());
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
        // "Production done by" from the job allocation of that stage (Puja 07-12-2026); the user can still change it.
        prefillFromCard(next ? [next] : r.data);
      });
      return;
    }
    if (!machineId) return setLines([]);
    void machineLinesAction(machineId, cardQ).then((r) => {
      if (!r.success) return setErr(r.error);
      setLines(r.data);
      prefillFromCard(r.data);
    });
  }, [machineId, cardQ, qr, prefillFromCard]);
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
    const lm = labourMissing(labour);
    if (lm) return setSt((s) => ({ ...s, [k]: { state: 'error', text: lm } }));
    setSt((s) => ({ ...s, [k]: { state: 'saving', text: 'saving…' } }));
    const mId = qr?.line || !machineId ? (l.machineId ?? machineId) : machineId;
    if (!mId) return setSt((s) => ({ ...s, [k]: { state: 'error', text: 'No machine on this stage – choose your machine' } }));
    const r = await saveEntryAction({ cardLineId: l.cardLineId, operation: l.operation, machineId: mId, qty, remark: remark[k] ?? '', device: navigator.userAgent, ...head, ...labour });
    if (!r.success) return setSt((s) => ({ ...s, [k]: { state: 'error', text: r.error } }));
    setVal((v) => ({ ...v, [k]: '' }));
    setRemark((v) => ({ ...v, [k]: '' }));
    setSt((s) => ({ ...s, [k]: { state: 'saved', text: `saved ${tm(r.data.savedAt)} · made ${r.data.made}${r.data.materialSource ? ` · ${r.data.materialSource === 'OLD_STOCK' ? 'old stock' : 'new bar'}` : ''}`, warn: r.data.warnings, entryId: r.data.entryId } }));
    setLines((ls) => ls.map((x) => (key(x) === k ? { ...x, made: r.data.made, balance: r.data.balance, lastAt: r.data.savedAt, status: r.data.lineStatus, ready: Math.max(0, x.ready - qty) } : x)));
    // The next stage of the same line now has these pieces ready.
    if (qr?.line) load();
  };

  // Optional photo (phone camera) of an entry just saved.
  const addPhoto = async (k: string, entryId: number, f: File | undefined) => {
    if (!f) return;
    const fd = new FormData();
    fd.set('entryId', String(entryId));
    fd.set('photo', f);
    const r = await attachEntryPhotoAction(fd);
    setSt((s) => ({ ...s, [k]: { ...s[k], text: r.success ? `${s[k]?.text ?? ''} · photo stored` : r.error, state: r.success ? 'saved' : 'error' } }));
  };

  // One cut length on several marks of a card (same operation): Satya enters the total, the app
  // proposes the split (order priority, ready / balance), he corrects the pieces per mark and confirms.
  const groups = useMemo(() => {
    const g = new Map<string, EntryLine[]>();
    for (const l of lines) {
      if (l.status === 'CLOSED') continue;
      const k = `${l.cardNo}|${l.operation}|${l.cutLengthMm}`;
      g.set(k, [...(g.get(k) ?? []), l]);
    }
    return [...g.entries()].filter(([, ls]) => ls.length > 1);
  }, [lines]);
  const propose = (gk: string, ls: EntryLine[], total: string) => {
    const t = Number(total);
    const p = proposeSplit(Number.isInteger(t) ? t : 0, ls.map((l) => ({ key: String(l.cardLineId), markNo: l.markNo, balance: l.balance, ready: l.prevOp ? l.ready : null })));
    setSplit((s) => ({ ...s, [gk]: { total, pcs: Object.fromEntries(p.alloc.map((a) => [Number(a.key), String(a.pieces)])), msg: p.excess ? `${p.excess} piece(s) more than the balance – put them on a mark (flagged as more than planned) or check the total.` : undefined } }));
  };
  const saveSplit = async (gk: string, ls: EntryLine[]) => {
    const sp = split[gk];
    if (!sp) return;
    const l0 = ls[0];
    const lm = labourMissing(labour);
    if (lm) return setSplit((s) => ({ ...s, [gk]: { ...sp, msg: lm, ok: false } }));
    const mId = qr?.line || !machineId ? (l0.machineId ?? machineId) : machineId;
    const r = await saveSplitAction({ total: Number(sp.total), operation: l0.operation, machineId: mId, split: ls.map((l) => ({ cardLineId: l.cardLineId, pieces: Number(sp.pcs[l.cardLineId] || 0) })), device: navigator.userAgent, ...head, ...labour });
    if (!r.success) return setSplit((s) => ({ ...s, [gk]: { ...sp, msg: r.error, ok: false } }));
    setSplit((s) => ({ ...s, [gk]: { total: '', pcs: {}, ok: true, msg: `Saved: ${r.data.lines.map((x) => `${x.markNo} → made ${x.made}`).join(', ')}${r.data.lines.some((x) => x.warnings.length) ? ' ⚠ ' + r.data.lines.flatMap((x) => x.warnings).join(' ') : ''}` } }));
    load();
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
    const lm = labourMissing(labour);
    if (lm) return setOtherMsg(lm);
    const fd = new FormData();
    fd.set('input', JSON.stringify({ machineId, operation: other.operation || machine?.operation, orderId: other.orderId, manualMarkNo: other.manualMarkNo, sectionKey: other.sectionKey, lengthMm: other.lengthMm, pieces: other.pieces, remark: other.remark, device: navigator.userAgent, ...head, ...labour, moveKey: otherMove }));
    if (otherPhoto) fd.set('photo', otherPhoto);
    const r = await saveOtherAction(fd);
    if (!r.success) return setOtherMsg(r.error);
    setOtherMsg(`Saved ${tm(r.data.savedAt)} – ${'autoMapped' in r.data && r.data.autoMapped ? `booked on ${r.data.autoMapped} (Auto – within Puja rules), no flag` : other.orderId ? 'does not fit the order line – map it on the mapping screen / Flags to Puja' : 'flagged to Puja (map it to its order)'}.`);
    setOther({ open: false, operation: '', orderId: '', manualMarkNo: '', sectionKey: '', lengthMm: '', pieces: '', remark: '' });
    setOtherPhoto(null);
    setOtherMove(newMoveKey());
  };

  return (
    <div className="mx-auto max-w-xl space-y-3 p-3 text-slate-900">
      <div className="flex items-center gap-2">
        <h1 className="mr-auto text-xl font-bold">Production Entry</h1>
        <a className="text-sm text-blue-700 underline" href="/production/daily/list">List</a>
        <a className="text-sm text-blue-700 underline" href="/production/daily/map">To be mapped</a>
        <a className="text-sm text-blue-700 underline" href="/production/plan">Daily Plan</a>
      </div>
      {err && <div className="rounded bg-red-50 p-2 text-sm text-red-800">{err}</div>}

      <div className="grid grid-cols-2 gap-2">
        <label className="text-sm font-semibold text-slate-700">
          Date
          <input type="date" className={field} value={head.date} max={istToday()} onChange={(e) => setH('date', e.target.value || istToday())} />
        </label>
        <label className="text-sm font-semibold text-slate-700">
          Shift
          <select className={field} value={head.shift} onChange={(e) => setH('shift', e.target.value)}>
            {['A', 'B', 'C'].map((x) => <option key={x} value={x}>Shift {x}</option>)}
          </select>
        </label>
        <input className={field} placeholder="Operator name" value={head.operatorName} onChange={(e) => setH('operatorName', e.target.value)} />
        <select className={field} value={head.materialSource} onChange={(e) => setH('materialSource', e.target.value)} title="Material source of the cut pieces">
          <option value="">Source: from the bar (auto)</option>
          <option value="OLD_STOCK">Old stock line</option>
          <option value="NEW_BAR">New material bar</option>
        </select>
      </div>
      <LabourPicker value={labour} onChange={setLabour} big idPrefix="pe" />
      {head.date !== istToday() && <p className="rounded bg-amber-50 p-2 text-sm font-semibold text-amber-800">Back-entry: entries are saved for {head.date}, shift {head.shift}.</p>}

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

      {canEdit &&
        !manual &&
        groups.map(([gk, ls]) => {
          const sp = split[gk];
          const sum = ls.reduce((a, l) => a + Number(sp?.pcs[l.cardLineId] || 0), 0);
          return (
            <div key={gk} className="rounded-lg border-2 border-blue-300 bg-blue-50 p-3">
              <b>
                {ls[0].cardNo} · {ls[0].opLabel} · cut {ls[0].cutLengthMm} mm is on {ls.length} marks
              </b>
              <div className="text-xs text-slate-600">Type the total pieces cut at this length; check the split per mark and confirm.</div>
              <div className="mt-2 grid grid-cols-[1fr_auto] gap-2">
                <input className={field} inputMode="numeric" placeholder="Total pieces" value={sp?.total ?? ''} onChange={(e) => propose(gk, ls, e.target.value.replace(/\D/g, ''))} />
                <span className="self-center text-sm">split {sum}</span>
              </div>
              {sp?.total && (
                <div className="mt-2 space-y-1">
                  {ls.map((l) => (
                    <div key={l.cardLineId} className="grid grid-cols-[1fr_6rem] items-center gap-2 text-sm">
                      <span>
                        <b><PartMark markNo={l.markNo} partNo={l.partNo} /></b> · {worksOrderNo(l.orderId)} · bal {l.balance}{l.prevOp ? ` · ready ${l.ready}` : ''}
                      </span>
                      <input className={field} inputMode="numeric" value={sp.pcs[l.cardLineId] ?? ''} onChange={(e) => setSplit((s) => ({ ...s, [gk]: { ...sp, pcs: { ...sp.pcs, [l.cardLineId]: e.target.value.replace(/\D/g, '') } } }))} />
                    </div>
                  ))}
                  <button className="h-12 w-full rounded-lg bg-blue-600 font-semibold text-white disabled:opacity-50" disabled={sum !== Number(sp.total)} onClick={() => void saveSplit(gk, ls)}>
                    {sum === Number(sp.total) ? 'Confirm split & save' : `Split ${sum} ≠ total ${sp.total}`}
                  </button>
                </div>
              )}
              {sp?.msg && <div className={`mt-1 text-sm ${sp.ok ? 'text-green-700' : 'text-amber-800'}`}>{sp.msg}</div>}
            </div>
          );
        })}

      {!manual && lines.map((l) => {
        const k = key(l);
        const s = st[k];
        return (
          <div key={k} className={`rounded-lg border p-3 ${l.status === 'CLOSED' ? 'border-green-300 bg-green-50' : 'border-slate-200 bg-white'}`}>
            <div className="flex items-baseline justify-between gap-2">
              <b className="text-base"><PartMark markNo={l.markNo} partNo={l.partNo} /></b>
              <span className="text-xs text-slate-500">{l.cardNo}</span>
            </div>
            <div className="text-sm text-slate-700">
              {l.sectionLabel} · cut <b>{l.cutLengthMm} mm</b> · {l.opLabel}{(qr?.line || !machineId) && l.machineCode ? ` @ ${l.machineCode}` : ''} · {worksOrderNo(l.orderId)}
              {/* Puja 10-12-2026: BOM status + link on every entry line. */}
              {l.orderId ? <> <BomChip orderId={l.orderId} /></> : null}
              {l.priority && l.priority !== 'NORMAL' && <span className={`ml-1 rounded px-1 text-xs font-semibold ${l.priority === 'HIGH' ? 'bg-red-100 text-red-800' : 'bg-slate-100 text-slate-600'}`}>{l.priority === 'HIGH' ? 'High' : 'Low'}</span>}
              {l.partCode && <> · {l.partCode}</>}
              {l.partDrawingFileId && <> · <a className="text-blue-700 underline" href={`/api/drawings/open?id=${l.partDrawingFileId}&mark=${encodeURIComponent(l.markNo)}`} target="_blank" rel="noreferrer">part drawing</a></>}
              {l.partDrawingRef && <span className="text-[11px] text-slate-500"> ({l.partDrawingRef})</span>}
              {l.approved && <> · <ApprovedDrawingCell a={l.approved} compact /></>}
            </div>
            {l.job && (
              <div className="mt-1 text-xs text-slate-600">
                Job to (card): <b>{jobLabel(l.job)}</b>
                {labour.labourBy && labourDiffers(l.job, { labourBy: labour.labourBy, contractorPartyId: Number(labour.contractorPartyId) || null }) && (
                  <span className="ml-1 font-semibold text-amber-800">
                    – “Production done by” differs (noted on save){' '}
                    <button type="button" className="underline" onClick={() => setLabourState(labourPrefill(l.job)!)}>use card</button>
                  </span>
                )}
              </div>
            )}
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
              {canEdit && s?.entryId && (
                <label className="ml-2 cursor-pointer text-blue-700 underline">
                  + photo
                  <input type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => void addPhoto(k, s.entryId!, e.target.files?.[0])} />
                </label>
              )}
              {/* Rule 218: kanta slips of the entry just saved, next to its photo. */}
              {canEdit && s?.entryId ? (
                <span className="ml-2">
                  <KantaRecordCell stage="PRODUCTION" refKind="PRODUCTION_ENTRY" refId={s.entryId} canEdit title={`Kanta slips – entry ${l.markNo}`} />
                </span>
              ) : null}
              {s?.warn?.map((w, i) => <div key={i} className="font-semibold text-amber-700">⚠ {w}</div>)}
            </div>
          </div>
        );
      })}

      {canEdit && machine && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-3">
          {!other.open ? (
            <button className="h-12 w-full rounded-lg bg-white text-base font-semibold text-amber-800" onClick={() => setOther((o) => ({ ...o, open: true, operation: machine.operation }))}>Other / Manual – to be mapped …</button>
          ) : (
            <div className="space-y-2">
              <b>Other – against order (short supply)</b>
              <div className="text-xs text-slate-600">Order not on a card yet (BOM / cutting plan not loaded): choose the order and type the mark no. + cut length – mapped later to the card line / BOM mark. Without an order a remark is required.</div>
              <select className={field} value={other.orderId} onChange={(e) => setOther((o) => ({ ...o, orderId: e.target.value }))}>
                <option value="">Against order: ___ (optional – else flagged to map later)</option>
                {orders.map((o) => <option key={o.id} value={o.id}>{worksOrderNo(o.id)}</option>)}
              </select>
              {other.orderId && <input className={field} placeholder="Mark no. (as on the drawing / BOM)" value={other.manualMarkNo} onChange={(e) => setOther((o) => ({ ...o, manualMarkNo: e.target.value.toUpperCase() }))} />}
              <select className={field} value={other.operation} onChange={(e) => setOther((o) => ({ ...o, operation: e.target.value }))}>
                {OPS.map((o) => <option key={o} value={o}>{o}</option>)}
              </select>
              <input className={field} placeholder="Section (optional)" value={other.sectionKey} onChange={(e) => setOther((o) => ({ ...o, sectionKey: e.target.value }))} />
              <input className={field} inputMode="numeric" placeholder={other.orderId ? 'Cut length mm' : 'Length mm (optional)'} value={other.lengthMm} onChange={(e) => setOther((o) => ({ ...o, lengthMm: e.target.value.replace(/\D/g, '') }))} />
              <input className={field} inputMode="numeric" placeholder="Pieces" value={other.pieces} onChange={(e) => setOther((o) => ({ ...o, pieces: e.target.value.replace(/\D/g, '') }))} />
              <input className={field} placeholder={other.orderId ? 'Remark (optional)' : 'Remark (mandatory)'} value={other.remark} onChange={(e) => setOther((o) => ({ ...o, remark: e.target.value }))} />
              <label className="block text-sm">
                Photo (optional)
                <input type="file" accept="image/*" capture="environment" className="block w-full text-sm" onChange={(e) => setOtherPhoto(e.target.files?.[0] ?? null)} />
              </label>
              <KantaSlips
                key={otherMove}
                stage="PRODUCTION"
                moveKey={otherMove}
                title="Kanta slips (optional – empty / loaded vehicle)"
                onChange={(m) =>
                  setOther((o) => {
                    const f = kantaFill(m.net, { note: o.remark });
                    return f?.note !== undefined ? { ...o, remark: f.note.slice(0, 1000) } : o;
                  })
                }
              />
              <div className="grid grid-cols-2 gap-2">
                <button className="h-12 rounded-lg bg-slate-200 font-semibold" onClick={() => setOther((o) => ({ ...o, open: false }))}>Cancel</button>
                <button className="h-12 rounded-lg bg-amber-600 font-semibold text-white" onClick={saveOther}>Record</button>
              </div>
            </div>
          )}
          {otherMsg && <div className="mt-1 text-sm">{otherMsg}</div>}
        </div>
      )}
      {showOldEntries && (
        <p className="text-xs text-slate-500">
          Earlier daily entries (before 01-12-2026): <a className="underline" href="/production/daily/old">old entry list</a>.
        </p>
      )}
    </div>
  );
}
