'use client';

import { useCallback, useEffect, useState } from 'react';
import { BomChip } from '@/components/BomChip';
import {
  closeOutsideCardAction,
  createOutsideCardAction,
  markOutsideAction,
  outsideChallansAction,
  outsideOverviewAction,
  recordCheckAction,
  saveJobChallanAction,
  saveOutsideProcessAction,
  setMarkOutsideAction,
  updateOutsideCardAction,
} from '@/app/actions/outsideJob';
import { AddEntryDialog } from '@/components/hub/AddEntryDialog';
import { KantaRecordCell, KantaSlips, newMoveKey } from '@/modules/factory/ui/KantaSlips';
import { CopiesCell } from '@/modules/registers/ui/CopyUpload';
import { MaterialPicker, type PickRow } from '@/components/hub/MaterialPicker';
import { worksOrderNo } from '@/lib/orders/worksOrder';
import type { ChallanView, MarkOutsideRow, OutsideCardView, PartyBalance, ProcessRow } from '../types';

// Outside job work (Puja 01-12-2026): threading is not done at Ceebuild. Threaded marks (foundation bolts,
// stay rods, eye bolts, any threaded part) get a card to Wasim at the G.M. Dalui unit after cutting –
// automatically at the release of the daily plan, or by hand here. Challan out / in against the cards,
// count on return and "thread fit checked (nut runs freely)" before the next stage. No money.

const today = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
const field = 'h-9 rounded border border-slate-300 bg-white px-2 text-sm';
const btn = 'h-9 rounded px-3 text-sm font-semibold disabled:opacity-50';
const th = 'border-b border-slate-300 bg-slate-100 px-2 py-1.5 text-left text-xs font-bold uppercase text-slate-700';
const td = 'border-b border-slate-200 px-2 py-1 align-top text-[13px]';
const STAGE: Record<string, string> = { OPEN: 'To send', AT_PARTY: 'At party', CHECK_PENDING: 'Check pending', PART_SENT: 'Balance to send', CLEARED: 'Cleared', CLOSED: 'Closed', CANCELLED: 'Cancelled' };
const STAGE_TONE: Record<string, string> = { OPEN: 'bg-slate-100', AT_PARTY: 'bg-blue-50 text-blue-800', CHECK_PENDING: 'bg-amber-100 text-amber-900', PART_SENT: 'bg-amber-50', CLEARED: 'bg-green-100 text-green-800', CLOSED: 'bg-slate-200', CANCELLED: 'bg-slate-200 line-through' };

type Overview = { cards: OutsideCardView[]; balances: PartyBalance[]; processes: ProcessRow[]; parties: { id: number; name: string; contactPerson: string | null }[]; orders: { id: number; poNumber: string }[] };

export function OutsideJobPage({ canEdit, admin }: { canEdit: boolean; admin: boolean }) {
  const [tab, setTab] = useState<'cards' | 'new' | 'marks' | 'challans' | 'master'>('cards');
  const [ov, setOv] = useState<Overview | null>(null);
  const [filter, setFilter] = useState({ status: 'OPEN', orderId: '', q: '' });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [qty, setQty] = useState<Record<number, string>>({});
  const [ch, setCh] = useState({ date: today(), partyRef: '', vehicleNo: '', remarks: '' });
  const [check, setCheck] = useState<Record<number, { rejected: string; note: string; confirm: boolean }>>({});
  const [edit, setEdit] = useState<OutsideCardView | null>(null);

  const load = useCallback(() => void outsideOverviewAction(filter).then((r) => (r.success ? setOv(r.data) : setMsg({ ok: false, text: r.error }))), [filter]);
  useEffect(load, [load]);

  const run = async <T,>(p: Promise<{ success: true; data: T } | { success: false; error: string }>, ok: (d: T) => string) => {
    setBusy(true);
    setMsg(null);
    const r = await p;
    setBusy(false);
    if (!r.success) return setMsg({ ok: false, text: r.error }), null;
    setMsg({ ok: true, text: ok(r.data) });
    load();
    return r.data;
  };

  // Kanta slips of the vehicle (Puja 09-12-2026): one movement key per entry; linked to the challan on save.
  const [slipDir, setSlipDir] = useState<'OUT' | 'IN'>('OUT');
  const [jwMove, setJwMove] = useState(() => newMoveKey());
  const [popMove, setPopMove] = useState(() => newMoveKey());
  const challan = async (direction: 'OUT' | 'IN') => {
    const lines = Object.entries(qty).filter(([, v]) => Number(v) > 0).map(([cardId, v]) => ({ cardId: Number(cardId), qty: Number(v) }));
    const d = await run(saveJobChallanAction({ direction, ...ch, moveKey: jwMove, lines }), (x) => `Challan ${x.challanNo} saved.`);
    if (d) {
      setJwMove(newMoveKey());
      setQty({});
      window.open(`/api/production/outside/pdf?challan=${d.id}`, '_blank');
    }
  };

  const cards = ov?.cards ?? [];
  // "+ Add entry" pane / pop-up (user 04-12-2026): cards live for send-out / receive-back picked from a searchable
  // multi-select list (pieces per card); one challan for all ticked cards.
  const [popDir, setPopDir] = useState<'OUT' | 'IN'>('OUT');
  const [pick, setPick] = useState<Record<string, string>>({});
  const popSave = async () => {
    const lines = Object.entries(pick).map(([cardId, v]) => ({ cardId: Number(cardId), qty: Number(v) })).filter((l) => l.qty > 0);
    const d = await run(saveJobChallanAction({ direction: popDir, ...ch, moveKey: popMove, lines }), (x) => `Challan ${x.challanNo} saved.`);
    if (d) {
      setPopMove(newMoveKey());
      setPick({});
      window.open(`/api/production/outside/pdf?challan=${d.id}`, '_blank');
    }
  };
  const openCards = cards.filter((c) => c.status === 'OPEN');
  const pickRows: PickRow[] = openCards
    .map((c) => ({ c, avail: popDir === 'OUT' ? c.toSend : c.withParty }))
    .filter((x) => x.avail > 0)
    .map(({ c, avail }) => ({
      key: String(c.id),
      label: <><b>{worksOrderNo(c.orderId)}</b> · {c.markNo} · {c.cardNo}</>,
      detail: [c.processLabel, c.partyName, c.sectionLabel && c.cutLengthMm ? `${c.sectionLabel} × ${c.cutLengthMm}` : c.sectionLabel, c.threadSize].filter(Boolean).join(' · '), // party-ok: job worker (G.M. Dalui), not the client
      search: `${worksOrderNo(c.orderId)} ${c.markNo} ${c.cardNo} ${c.partyName} ${c.sectionLabel ?? ''}`, // party-ok: job worker (G.M. Dalui), not the client
      available: avail,
    }));
  const entryForm = (
    <div className="grid gap-3 text-sm">
      <div className="flex flex-wrap gap-4">
        <label><input type="radio" checked={popDir === 'OUT'} onChange={() => (setPopDir('OUT'), setPick({}), setPopMove(newMoveKey()))} /> Send out (cut, not yet sent)</label>
        <label><input type="radio" checked={popDir === 'IN'} onChange={() => (setPopDir('IN'), setPick({}), setPopMove(newMoveKey()))} /> Received back (with the party)</label>
      </div>
      <MaterialPicker rows={pickRows} value={pick} onChange={setPick} availableLabel={popDir === 'OUT' ? 'Ready to send' : 'With party'} />
      {canEdit && <KantaSlips key={popMove} stage={popDir === 'IN' ? 'OUTSIDE_IN' : 'OUTSIDE_OUT'} moveKey={popMove} onChange={(m) => m.net.vehicleNos[0] && setCh((c) => ({ ...c, vehicleNo: c.vehicleNo || m.net.vehicleNos[0] }))} />}
      {canEdit && (
        <div className="flex flex-wrap gap-2">
          <input type="date" className={field} value={ch.date} onChange={(e) => setCh({ ...ch, date: e.target.value })} />
          <input className={field} placeholder="Party challan no. (on return)" value={ch.partyRef} onChange={(e) => setCh({ ...ch, partyRef: e.target.value })} />
          <input className={field} placeholder="Vehicle no." value={ch.vehicleNo} onChange={(e) => setCh({ ...ch, vehicleNo: e.target.value })} />
          <input className={field} placeholder="Remarks" value={ch.remarks} onChange={(e) => setCh({ ...ch, remarks: e.target.value })} />
          <button className={`${btn} bg-blue-600 text-white`} disabled={busy || !Object.values(pick).some((v) => Number(v) > 0)} onClick={() => void popSave()}>Save {popDir === 'OUT' ? 'send-out challan' : 'received-back count'}</button>
        </div>
      )}
      <p className="text-xs text-slate-600">One challan for all ticked cards (one party per challan). Send out: not more than cut. Received back: tick the fit check on the return line before the next stage.</p>
    </div>
  );
  return (
    <div className="space-y-3 p-3 text-slate-900">
      <div className="flex flex-wrap items-baseline gap-3">
        <h1 className="text-xl font-bold">Outside job work</h1>
        {canEdit && (
          <AddEntryDialog title="Fabrication job work – add entry" label="+ Add entry – job work">
            {entryForm}
          </AddEntryDialog>
        )}
        <span className="text-xs text-slate-600">Threading at G.M. Dalui (Wasim) after cutting · challan out / in · count + thread fit check before the next stage · galvanising stays on the order&apos;s galvanising challans</span>
      </div>
      <section className="rounded-lg border border-slate-200 bg-white p-3">
        <h2 className="mb-2 text-sm font-bold">Fabrication job work – material live to send out / receive back</h2>
        {entryForm}
      </section>
      <div className="flex gap-1 border-b">
        {(['cards', 'new', 'marks', 'challans', ...(admin ? ['master'] : [])] as const).map((t) => (
          <button key={t} className={`px-3 py-2 text-sm font-semibold ${tab === t ? 'border-b-2 border-blue-600 text-blue-700' : 'text-slate-600'}`} onClick={() => setTab(t as typeof tab)}>
            {{ cards: 'Cards', new: 'New card', marks: 'Marks needing threading', challans: 'Challans', master: 'Process master' }[t]}
          </button>
        ))}
      </div>
      {msg && <div className={`rounded p-2 text-sm ${msg.ok ? 'bg-green-50 text-green-800' : 'bg-red-50 text-red-800'}`}>{msg.text}</div>}

      {tab === 'cards' && (
        <>
          {!!ov?.balances.length && (
            <div className="flex flex-wrap gap-2">
              {ov.balances.map((b) => (
                <div key={`${b.partyName}|${b.process}` /* party-ok: job worker, not the client */} className="rounded border border-slate-200 bg-white px-3 py-2 text-sm">
                  <b>{b.partyName /* party-ok: job worker, not the client */}</b> · {b.process}: {b.cards} open card(s) · <b>{b.withParty}</b> pcs with party · {b.toCheck} to check{b.overdue ? <span className="ml-1 font-bold text-red-700">· {b.overdue} overdue</span> : null}
                </div>
              ))}
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <select className={field} value={filter.status} onChange={(e) => setFilter({ ...filter, status: e.target.value })}>
              <option value="OPEN">Open cards</option>
              <option value="ALL">All cards</option>
            </select>
            <select className={field} value={filter.orderId} onChange={(e) => setFilter({ ...filter, orderId: e.target.value })}>
              <option value="">All orders</option>
              {ov?.orders.map((o) => <option key={o.id} value={o.id}>{worksOrderNo(o.id)}</option>)}
            </select>
            <input className={field} placeholder="Card / mark / PO" value={filter.q} onChange={(e) => setFilter({ ...filter, q: e.target.value })} />
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1200px] border-collapse bg-white">
              <thead>
                <tr>
                  {['Card', 'Process / party', 'Order / mark', 'Thread', 'Qty', 'Cut', 'Sent', 'With party', 'Back', 'Cleared', 'Required by', 'Stage', ...(canEdit ? ['Challan qty'] : []), ''].map((h) => <th key={h} className={th}>{h}</th>)}
                </tr>
              </thead>
              <tbody>
                {cards.map((c) => (
                  <tr key={c.id} className={c.overdue ? 'bg-red-50' : ''}>
                    <td className={td}>
                      <a className="font-semibold text-blue-700 underline" href={`/api/production/outside/pdf?card=${c.id}`} target="_blank" rel="noreferrer">{c.cardNo}</a>
                      {c.prodCardNo && <div className="text-xs text-slate-500">from {c.prodCardNo}</div>}
                    </td>
                    <td className={td}>{c.processLabel}<div className="text-xs text-slate-600">{c.partyName /* party-ok: job worker, not the client */}{c.contactPerson ? ` · ${c.contactPerson}` : ''}</div></td>
                    <td className={td}>{worksOrderNo(c.orderId)} <BomChip orderId={c.orderId} /><div className="font-semibold">{c.markNo}</div><div className="text-xs text-slate-500">{c.sectionLabel} {c.cutLengthMm ? `${c.cutLengthMm} mm` : ''}</div></td>
                    <td className={td}>{c.process === 'THREADING' ? `${c.threadSize ?? '?'} × ${c.threadPitchMm ?? '?'} · ${c.threadLengthMm ?? '?'} mm` : '–'}{!c.partDrawingFileId && <div className="text-xs text-amber-700">no production drawing</div>}</td>
                    <td className={td}>{c.qty}</td>
                    <td className={td}>{c.cut ?? '–'}</td>
                    <td className={td}>{c.sent}</td>
                    <td className={td}><b>{c.withParty}</b></td>
                    <td className={td}>{c.received}</td>
                    <td className={td}>{c.cleared}{c.rejected ? <div className="text-xs text-red-700">{c.rejected} rejected</div> : null}</td>
                    <td className={td}>{c.requiredBy ?? '–'}{c.overdue && <div className="text-xs font-bold text-red-700">OVERDUE</div>}</td>
                    <td className={td}><span className={`rounded px-1.5 py-0.5 text-xs font-semibold ${STAGE_TONE[c.stage] ?? ''}`}>{STAGE[c.stage] ?? c.stage}</span></td>
                    {canEdit && (
                      <td className={td}>
                        {c.status === 'OPEN' && <input className={`${field} w-20`} inputMode="numeric" placeholder={String(c.toSend || c.withParty || '')} value={qty[c.id] ?? ''} onChange={(e) => setQty({ ...qty, [c.id]: e.target.value.replace(/\D/g, '') })} />}
                      </td>
                    )}
                    <td className={td}>
                      {canEdit && c.status === 'OPEN' && <button className="text-xs text-blue-700 underline" onClick={() => setEdit(c)}>edit / close</button>}
                      {c.moves.filter((m) => m.direction === 'IN').map((m) => (
                        <div key={m.lineId} className="mt-1 rounded border border-slate-200 p-1 text-xs">
                          {m.challanNo}: {m.qty} back
                          {m.checkOk !== null ? (
                            <span className="text-green-800"> · checked ({m.qtyRejected} rejected) {m.checkedBy}</span>
                          ) : canEdit ? (
                            <div className="mt-1 space-y-1">
                              <label className="flex items-center gap-1 font-semibold text-amber-900">
                                <input type="checkbox" checked={check[m.lineId]?.confirm ?? false} onChange={(e) => setCheck({ ...check, [m.lineId]: { rejected: check[m.lineId]?.rejected ?? '0', note: check[m.lineId]?.note ?? '', confirm: e.target.checked } })} />
                                {c.checkLabel}
                              </label>
                              <div className="flex gap-1">
                                <input className="h-7 w-16 rounded border px-1" placeholder="rejected" value={check[m.lineId]?.rejected ?? ''} onChange={(e) => setCheck({ ...check, [m.lineId]: { confirm: check[m.lineId]?.confirm ?? false, note: check[m.lineId]?.note ?? '', rejected: e.target.value.replace(/\D/g, '') } })} />
                                <input className="h-7 w-28 rounded border px-1" placeholder="note" value={check[m.lineId]?.note ?? ''} onChange={(e) => setCheck({ ...check, [m.lineId]: { confirm: check[m.lineId]?.confirm ?? false, rejected: check[m.lineId]?.rejected ?? '0', note: e.target.value } })} />
                                <button className="rounded bg-green-600 px-2 text-white" disabled={busy} onClick={() => void run(recordCheckAction({ lineId: m.lineId, rejected: Number(check[m.lineId]?.rejected || 0), note: check[m.lineId]?.note ?? '', confirm: check[m.lineId]?.confirm === true }), (x) => `${x.ok} piece(s) cleared for the next stage${x.rejected ? `, ${x.rejected} rejected (send again)` : ''}.`)}>Save</button>
                              </div>
                            </div>
                          ) : (
                            <span className="text-amber-800"> · check pending</span>
                          )}
                        </div>
                      ))}
                    </td>
                  </tr>
                ))}
                {ov && !cards.length && (
                  <tr>
                    <td className={td} colSpan={14}>No cards. Cards are made automatically when a daily plan with threaded marks is released, or under “New card”.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          {canEdit && (
            <div className="rounded border border-slate-200 bg-white p-3">
              <b className="text-sm">Challan for the quantities typed above (one party per challan)</b>
              <div className="mt-2 flex flex-wrap gap-2">
                <input type="date" className={field} value={ch.date} onChange={(e) => setCh({ ...ch, date: e.target.value })} />
                <input className={field} placeholder="Party challan no. (on return)" value={ch.partyRef} onChange={(e) => setCh({ ...ch, partyRef: e.target.value })} />
                <input className={field} placeholder="Vehicle no." value={ch.vehicleNo} onChange={(e) => setCh({ ...ch, vehicleNo: e.target.value })} />
                <input className={field} placeholder="Remarks" value={ch.remarks} onChange={(e) => setCh({ ...ch, remarks: e.target.value })} />
                <button className={`${btn} bg-blue-600 text-white`} disabled={busy || !Object.values(qty).some((v) => Number(v) > 0) || slipDir !== 'OUT'} onClick={() => void challan('OUT')}>Send out (challan)</button>
                <button className={`${btn} bg-green-600 text-white`} disabled={busy || !Object.values(qty).some((v) => Number(v) > 0) || slipDir !== 'IN'} onClick={() => void challan('IN')}>Received back (count)</button>
              </div>
              {/* Puja 09-12-2026: kanta slips (empty / loaded vehicle) for this movement; the net is kept with the challan. */}
              <div className="mt-2 space-y-1">
                <label className="text-xs">This entry is{' '}
                  <select className="h-7 rounded border px-1 text-xs" value={slipDir} onChange={(e) => (setSlipDir(e.target.value === 'IN' ? 'IN' : 'OUT'), setJwMove(newMoveKey()))}>
                    <option value="OUT">Send out</option>
                    <option value="IN">Received back</option>
                  </select>
                </label>
                <KantaSlips key={jwMove} stage={slipDir === 'IN' ? 'OUTSIDE_IN' : 'OUTSIDE_OUT'} moveKey={jwMove} onChange={(m) => !ch.vehicleNo && m.net.vehicleNos[0] && setCh((c) => ({ ...c, vehicleNo: c.vehicleNo || m.net.vehicleNos[0] }))} />
              </div>
              <p className="mt-1 text-xs text-slate-600">One challan = one party: tick only cards of the same party. Send out: not more than cut on the production card. Received back: counted against the card; then tick “{ov?.processes.find((p) => p.code === 'THREADING')?.checkLabel ?? 'Thread fit checked (nut runs freely)'}” on the return line – until then the next stage of the mark is blocked.</p>
            </div>
          )}
          {edit && <EditCard c={edit} onClose={() => setEdit(null)} run={run} busy={busy} />}
        </>
      )}

      {tab === 'new' && ov && <NewCard ov={ov} run={run} busy={busy} canEdit={canEdit} />}
      {tab === 'marks' && ov && <MarksTab orders={ov.orders} canEdit={canEdit} />}
      {tab === 'challans' && <ChallansTab canEdit={canEdit} />}
      {tab === 'master' && ov && admin && <MasterTab ov={ov} run={run} />}
    </div>
  );
}

type Run = <T>(p: Promise<{ success: true; data: T } | { success: false; error: string }>, ok: (d: T) => string) => Promise<T | null>;

function EditCard({ c, onClose, run, busy }: { c: OutsideCardView; onClose: () => void; run: Run; busy: boolean }) {
  const [v, setV] = useState({ threadSize: c.threadSize ?? '', threadPitchMm: c.threadPitchMm?.toString() ?? '', threadLengthMm: c.threadLengthMm?.toString() ?? '', requiredBy: c.requiredBy ?? '', qty: String(c.qty), contactPerson: c.contactPerson ?? '', remarks: c.remarks ?? '', note: '' });
  const s = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement>) => setV({ ...v, [k]: e.target.value });
  return (
    <div className="rounded border border-blue-300 bg-blue-50 p-3 text-sm">
      <b>{c.cardNo} – {c.markNo}</b>
      <div className="mt-2 flex flex-wrap gap-2">
        <input className={field} placeholder="Thread size (M20)" value={v.threadSize} onChange={s('threadSize')} />
        <input className={field} placeholder="Pitch mm" value={v.threadPitchMm} onChange={s('threadPitchMm')} />
        <input className={field} placeholder="Thread length mm" value={v.threadLengthMm} onChange={s('threadLengthMm')} />
        <input type="date" className={field} value={v.requiredBy} onChange={s('requiredBy')} />
        <input className={field} placeholder="Qty" value={v.qty} onChange={s('qty')} />
        <input className={field} placeholder="Contact" value={v.contactPerson} onChange={s('contactPerson')} />
        <input className={field} placeholder="Remarks" value={v.remarks} onChange={s('remarks')} />
        <button className={`${btn} bg-blue-600 text-white`} disabled={busy} onClick={() => void run(updateOutsideCardAction({ id: c.id, ...v }), () => `${c.cardNo} saved.`).then((d) => d && onClose())}>Save</button>
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        <input className={`${field} w-72`} placeholder="Note to close / cancel" value={v.note} onChange={s('note')} />
        <button className={`${btn} bg-slate-700 text-white`} disabled={busy || c.withParty > 0} onClick={() => void run(closeOutsideCardAction({ id: c.id, status: 'CLOSED', note: v.note }), () => `${c.cardNo} closed.`).then((d) => d && onClose())}>Close card</button>
        <button className={`${btn} bg-red-600 text-white`} disabled={busy || c.sent > 0} onClick={() => void run(closeOutsideCardAction({ id: c.id, status: 'CANCELLED', note: v.note }), () => `${c.cardNo} cancelled.`).then((d) => d && onClose())}>Cancel card</button>
        <button className={`${btn} bg-white`} onClick={onClose}>Back</button>
      </div>
      {(c.withParty > 0 || c.sent > 0) && (
        <p className="mt-1 text-xs text-amber-800">
          {c.withParty > 0 ? `Close: ${c.withParty} pcs are still with the party – receive them back first. ` : ''}
          {c.sent > 0 ? 'Cancel: material already sent on a challan – close the card instead once everything is back.' : ''}
        </p>
      )}
    </div>
  );
}

function NewCard({ ov, run, busy, canEdit }: { ov: Overview; run: Run; busy: boolean; canEdit: boolean }) {
  const th0 = ov.processes.find((p) => p.code === 'THREADING');
  const [v, setV] = useState({ process: 'THREADING', orderId: '', markNo: '', qty: '', partyId: th0?.defaultPartyId ? String(th0.defaultPartyId) : '', contactPerson: '', threadSize: '', threadPitchMm: '', threadLengthMm: '', requiredBy: '', remarks: '' });
  if (!canEdit) return <p className="text-sm">View only.</p>;
  const s = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const val = e.target.value;
    if (k === 'process') {
      const p = ov.processes.find((x) => x.code === val);
      return setV({ ...v, process: val, partyId: p?.defaultPartyId ? String(p.defaultPartyId) : v.partyId });
    }
    setV({ ...v, [k]: val });
  };
  return (
    <div className="max-w-3xl space-y-2 rounded border border-slate-200 bg-white p-3 text-sm">
      <p className="text-xs text-slate-600">For marks not on a daily plan card (cards from the daily plan are made automatically at release). Thread size / pitch default from the BOM description (e.g. “M20”) and the ISO coarse pitch.</p>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        <select className={field} value={v.process} onChange={s('process')}>
          {ov.processes.filter((p) => p.code !== 'KEYWAY_BIN' && p.active).map((p) => <option key={p.code} value={p.code}>{p.label}</option>)}
        </select>
        <select className={field} value={v.orderId} onChange={s('orderId')}>
          <option value="">Order (PO)</option>
          {ov.orders.map((o) => <option key={o.id} value={o.id}>{worksOrderNo(o.id)}</option>)}
        </select>
        <input className={field} placeholder="Mark no." value={v.markNo} onChange={s('markNo')} />
        <input className={field} placeholder="Qty" value={v.qty} onChange={s('qty')} />
        <select className={field} value={v.partyId} onChange={s('partyId')}>
          <option value="">Party</option>
          {ov.parties.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <input className={field} placeholder="Contact (Wasim)" value={v.contactPerson} onChange={s('contactPerson')} />
        <input type="date" className={field} title="Required by (blank = today + lead days)" value={v.requiredBy} onChange={s('requiredBy')} />
        <input className={field} placeholder="Remarks" value={v.remarks} onChange={s('remarks')} />
        {v.process === 'THREADING' && (
          <>
            <input className={field} placeholder="Thread size (auto)" value={v.threadSize} onChange={s('threadSize')} />
            <input className={field} placeholder="Pitch mm (auto)" value={v.threadPitchMm} onChange={s('threadPitchMm')} />
            <input className={field} placeholder="Thread length mm" value={v.threadLengthMm} onChange={s('threadLengthMm')} />
          </>
        )}
      </div>
      <button className={`${btn} bg-blue-600 text-white`} disabled={busy || !v.orderId || !v.markNo || !v.qty} onClick={() => void run(createOutsideCardAction(v), (x) => `Card ${x.cardNo} created.`)}>Create card</button>
    </div>
  );
}

function MarksTab({ orders, canEdit }: { orders: { id: number; poNumber: string }[]; canEdit: boolean }) {
  const [orderId, setOrderId] = useState('');
  const [rows, setRows] = useState<MarkOutsideRow[]>([]);
  const [msg, setMsg] = useState('');
  const [ed, setEd] = useState<Record<string, { threadSize: string; threadPitchMm: string; threadLengthMm: string }>>({});
  const load = useCallback(() => {
    if (!orderId) return setRows([]);
    void markOutsideAction(orderId).then((r) => (r.success ? setRows(r.data) : setMsg(r.error)));
  }, [orderId]);
  useEffect(load, [load]);
  const set = async (r: MarkOutsideRow, needed: boolean | 'AUTO') => {
    const e = ed[r.markNo];
    const res = await setMarkOutsideAction({ orderId, markNo: r.markNo, needed, threadSize: e?.threadSize ?? r.threadSize ?? '', threadPitchMm: e?.threadPitchMm ?? r.threadPitchMm ?? '', threadLengthMm: e?.threadLengthMm ?? r.threadLengthMm ?? '' });
    setMsg(res.success ? `${r.markNo} saved.` : res.error);
    load();
  };
  return (
    <div className="space-y-2">
      <p className="text-xs text-slate-600">Automatic: BOM description / mark with “thread”, “bolt”, “stay rod”, “eye bolt”, “stud” (FB-/SR-/EB- marks). Override per mark; the daily plan routes the “needs threading” marks to an outside card after cutting.</p>
      <select className={field} value={orderId} onChange={(e) => setOrderId(e.target.value)}>
        <option value="">Choose the order</option>
        {orders.map((o) => <option key={o.id} value={o.id}>{worksOrderNo(o.id)}</option>)}
      </select>
      {msg && <p className="text-sm">{msg}</p>}
      <table className="w-full border-collapse bg-white">
        <thead>
          <tr>{['Mark', 'Description', 'Section / length', 'Qty', 'Needs threading', 'Thread size', 'Pitch', 'Thread length', ''].map((h) => <th key={h} className={th}>{h}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const e = ed[r.markNo] ?? { threadSize: r.threadSize ?? '', threadPitchMm: r.threadPitchMm?.toString() ?? '', threadLengthMm: r.threadLengthMm?.toString() ?? '' };
            const upd = (k: keyof typeof e, val: string) => setEd({ ...ed, [r.markNo]: { ...e, [k]: val } });
            return (
              <tr key={r.markNo} className={r.needed ? 'bg-violet-50' : ''}>
                <td className={td}><b>{r.markNo}</b></td>
                <td className={td}>{r.description}</td>
                <td className={td}>{r.sectionKey} {r.lengthMm ? `${r.lengthMm} mm` : ''}</td>
                <td className={td}>{r.qty}</td>
                <td className={td}>{r.needed ? 'YES' : 'no'} <span className="text-xs text-slate-500">({r.override === null ? 'auto' : 'set by hand'})</span></td>
                <td className={td}><input disabled={!canEdit} className={`${field} w-20`} value={e.threadSize} onChange={(x) => upd('threadSize', x.target.value)} /></td>
                <td className={td}><input disabled={!canEdit} className={`${field} w-16`} value={e.threadPitchMm} onChange={(x) => upd('threadPitchMm', x.target.value)} /></td>
                <td className={td}><input disabled={!canEdit} className={`${field} w-20`} value={e.threadLengthMm} onChange={(x) => upd('threadLengthMm', x.target.value)} /></td>
                <td className={td}>
                  {canEdit && (
                    <div className="flex gap-1">
                      <button className="rounded bg-violet-600 px-2 py-1 text-xs text-white" onClick={() => void set(r, true)}>Needs threading</button>
                      <button className="rounded bg-slate-200 px-2 py-1 text-xs" onClick={() => void set(r, false)}>Not threaded</button>
                      {r.override !== null && <button className="rounded bg-white px-2 py-1 text-xs underline" onClick={() => void set(r, 'AUTO')}>auto</button>}
                    </div>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function ChallansTab({ canEdit }: { canEdit: boolean }) {
  const [rows, setRows] = useState<ChallanView[]>([]);
  useEffect(() => void outsideChallansAction('').then((r) => r.success && setRows(r.data)), []);
  return (
    <table className="w-full border-collapse bg-white">
      <thead>
        <tr>{['Challan', 'Date', 'Kind', 'Out / in', 'Party', 'Lines', 'By', 'Copies (OCR)', 'Kanta slips'].map((h) => <th key={h} className={th}>{h}</th>)}</tr>
      </thead>
      <tbody>
        {rows.map((c) => (
          <tr key={c.id}>
            <td className={td}><a className="text-blue-700 underline" href={`/api/production/outside/pdf?challan=${c.id}`} target="_blank" rel="noreferrer">{c.challanNo}</a></td>
            <td className={td}>{c.date}</td>
            <td className={td}>{c.kind === 'KEYWAY' ? 'Square bar keyway' : 'Job work'}</td>
            <td className={td}>{c.direction}</td>
            <td className={td}>{c.partyName /* party-ok: job worker, not the client */}{c.partyRef ? ` (${c.partyRef})` : ''}</td>
            <td className={td}>{c.lines.map((l, k) => <div key={k}>{l.cardNo ? `${l.cardNo} ` : ''}{l.description} × {l.qty}</div>)}</td>
            <td className={td}>{c.createdBy}</td>
            {/* Annealing / threading challan copies, out and party's return (user 05-12-2026: "ANIL in / out" = annealing). */}
            <td className={td}><CopiesCell register="outside" entryId={c.id} canAttach={canEdit} /></td>
            {/* Rule 218: the challan's kanta slips (attached when saved, or later here). */}
            <td className={td}><KantaRecordCell stage={c.direction === 'IN' ? 'OUTSIDE_IN' : 'OUTSIDE_OUT'} refKind="OUTSIDE_CHALLAN" refId={c.id} canEdit={canEdit} title={`Kanta slips – challan ${c.challanNo}`} /></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function MasterTab({ ov, run }: { ov: Overview; run: Run }) {
  const [ed, setEd] = useState<Record<string, ProcessRow>>({});
  return (
    <table className="w-full border-collapse bg-white">
      <thead>
        <tr>{['Code', 'Label', 'Check on return', 'Default party', 'Contact', 'Lead days', 'Active', ''].map((h) => <th key={h} className={th}>{h}</th>)}</tr>
      </thead>
      <tbody>
        {ov.processes.map((p0) => {
          const p = ed[p0.code] ?? p0;
          const up = (patch: Partial<ProcessRow>) => setEd({ ...ed, [p0.code]: { ...p, ...patch } });
          return (
            <tr key={p0.code}>
              <td className={td}>{p.code}</td>
              <td className={td}><input className={field} value={p.label} onChange={(e) => up({ label: e.target.value })} /></td>
              <td className={td}><input className={`${field} w-72`} value={p.checkLabel} onChange={(e) => up({ checkLabel: e.target.value })} /></td>
              <td className={td}>
                <select className={field} value={p.defaultPartyId ?? ''} onChange={(e) => up({ defaultPartyId: Number(e.target.value) || null })}>
                  <option value="">–</option>
                  {ov.parties.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                </select>
              </td>
              <td className={td}><input className={`${field} w-28`} value={p.defaultContact ?? ''} onChange={(e) => up({ defaultContact: e.target.value })} /></td>
              <td className={td}><input className={`${field} w-16`} value={String(p.leadDays)} onChange={(e) => up({ leadDays: Number(e.target.value.replace(/\D/g, '')) || 0 })} /></td>
              <td className={td}><input type="checkbox" checked={p.active} onChange={(e) => up({ active: e.target.checked })} /></td>
              <td className={td}><button className={`${btn} bg-blue-600 text-white`} disabled={!ed[p0.code]} onClick={() => void run(saveOutsideProcessAction(p), () => `${p.code} saved.`)}>Save</button></td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
