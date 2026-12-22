'use client';

import { useCallback, useEffect, useState } from 'react';
import { galvReadyAction, saveGalvEntriesAction } from '@/app/actions/registers';
import { AddEntryDialog } from '@/components/hub/AddEntryDialog';
import { MaterialPicker, type PickRow } from '@/components/hub/MaterialPicker';
import type { GalvReadyRow } from '@/modules/registers/server/galvReady';
import { ProvisionalTag } from '@/modules/orders/ui/ProvisionalTag';
import { worksOrderNo } from '@/lib/orders/worksOrder';
import { galvOutPreviewAction } from '@/app/actions/kantaSlips';
import { KantaSlips, newMoveKey } from '@/modules/factory/ui/KantaSlips';
import { CopyUpload, type CopyResult } from './CopyUpload';
import type { MovementView } from '@/modules/factory/server/kantaSlips';
import type { GalvOutPreview } from '@/modules/registers/server/galvOutLots';
import { PriorityBadge } from '@/modules/production/ui/MarkPriorityBadge';

const field = 'h-9 rounded border border-slate-300 bg-white px-2 text-sm';
const today = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);

/** Galvanising job work: pane on the page + the same picker in the "+ Add entry" pop-up (user 04-12-2026). */
export function GalvEntryPane({ canEdit, onSaved }: { canEdit: boolean; onSaved?: () => void }) {
  const [data, setData] = useState<GalvData | null>(null);
  const [err, setErr] = useState('');
  const load = useCallback(() => void galvReadyAction().then((r) => (r.success ? setData(r.data) : setErr(r.error))), []);
  useEffect(load, [load]);
  return (
    <section className="rounded-lg border border-slate-200 bg-white p-3">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <h2 className="mr-auto text-sm font-bold">Galvanising job work – material live to send out / receive back</h2>
        {canEdit && (
          <AddEntryDialog title="Galvanising job work – add entry" label="+ Add entry – galvanising">
            <GalvEntryForm data={data} onSaved={() => (load(), onSaved?.())} />
          </AddEntryDialog>
        )}
      </div>
      {err && <p className="text-xs text-rose-700">{err}</p>}
      {canEdit ? <GalvEntryForm data={data} onSaved={() => (load(), onSaved?.())} /> : <GalvEntryForm data={data} readOnly />}
    </section>
  );
}

/** vendors = OUT (galvanisers with a GI master contract; Admin also "other"), vendorsIn = any galvaniser (fix 20). */
type GalvData = { rows: GalvReadyRow[]; vendors: { id: number; name: string }[]; vendorsIn?: { id: number; name: string }[] };

function GalvEntryForm({ data, onSaved, readOnly }: { data: GalvData | null; onSaved?: () => void; readOnly?: boolean }) {
  const [direction, setDirection] = useState<'OUT' | 'IN'>('OUT');
  const [pick, setPick] = useState<Record<string, string>>({});
  const [h, setH] = useState({ challanNo: '', date: today(), vendorId: '', blackWtKg: '', galvWtKg: '', remarks: '' });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const rows = (data?.rows ?? []).filter((r) => (direction === 'OUT' ? r.readyOut : r.pendingIn) > 0);
  const held = (data?.rows ?? []).filter((r) => r.reasons?.length);
  const pickRows: PickRow[] = rows.map((r) => ({
    key: `${r.orderId}|${r.markNo}`,
    // Rows come in galvanising OUT priority (P1 marks first, backlog 3.9) with the badge; PO-awaited orders tagged (3.10).
    label: <>{r.markPriority ? <><PriorityBadge p={r.markPriority} title={r.priorityWhy} />{' '}</> : null}<b>{worksOrderNo(r.orderId)}</b><ProvisionalTag po={r.poNumber /* party-ok: tag only, the PO is not shown */} /> · {r.markNo}</>,
    detail: [
      r.partNo ? `Part ${r.partNo}` : null,
      r.bomQty !== null && r.bomQty !== undefined ? `BOM qty ${r.bomQty}` : null,
      r.section,
      r.unitWtKg ? `${r.unitWtKg} kg/pc` : null,
      direction === 'IN' && r.with ? `with ${r.with}` : null,
      direction === 'OUT' && r.outsideReady ? `incl. ${r.outsideReady} cut outside (receipt-checked)` : null,
      // Backlog 3.10: the reason pieces cannot all go, on the row itself (never a silent refusal on save).
      direction === 'OUT' && r.reasons?.length ? `⚠ ${r.reasons.map((x) => x.text.split(' – ')[0]).join('; ')}` : null,
    ].filter(Boolean).join(' · '),
    search: `${worksOrderNo(r.orderId)} ${r.markNo} ${r.partNo ?? ''} ${r.section ?? ''} ${r.with ?? ''}`,
    available: direction === 'OUT' ? r.readyOut : r.pendingIn,
  }));
  // Puja 09-12-2026: OUT = kanta slips (empty / loaded) instead of a challan no.; black kg by RM inward backward mapping.
  const [moveKey, setMoveKey] = useState(() => newMoveKey());
  const [mv, setMv] = useState<MovementView | null>(null);
  const [pv, setPv] = useState<GalvOutPreview | null>(null);
  const [basis, setBasis] = useState<'RM_TRAIL' | 'KANTA'>('RM_TRAIL');
  const [vehicleNo, setVehicleNo] = useState('');
  const lines = Object.entries(pick).map(([k, v]) => ({ orderId: Number(k.split('|')[0]), markNo: k.split('|').slice(1).join('|'), pieces: Number(v) })).filter((l) => l.pieces > 0);
  const linesKey = JSON.stringify(lines);
  const netKg = mv?.net.state === 'COMPLETE' ? mv.net.netKg : null;
  useEffect(() => {
    if (direction !== 'OUT' || readOnly) return;
    const ls = JSON.parse(linesKey) as typeof lines;
    if (!ls.length) return setPv(null);
    const t = setTimeout(() => void galvOutPreviewAction(ls, moveKey).then((r) => r.success && setPv(r.data)), 300);
    return () => clearTimeout(t);
  }, [direction, readOnly, linesKey, moveKey, netKg]);
  const save = async () => {
    setBusy(true);
    setMsg(null);
    const r = await saveGalvEntriesAction(direction === 'OUT' ? { direction, date: h.date, vendorId: h.vendorId, remarks: h.remarks, vehicleNo, moveKey, blackBasis: basis, lines } : { direction, ...h, moveKey, lines });
    setBusy(false);
    if (!r.success) return setMsg({ ok: false, text: r.error });
    // After save (Puja 20-12-2026): how the move split over orders / marks, and what has to come back.
    const byOrder = new Map<number, number>();
    for (const l of lines) byOrder.set(l.orderId, (byOrder.get(l.orderId) ?? 0) + l.pieces);
    const split = [...byOrder].map(([o, n]) => `${worksOrderNo(o)} ${n.toLocaleString('en-IN')} pcs`).join(' · ');
    const back = direction === 'OUT' ? (netKg ? ` · ${Math.round(netKg).toLocaleString('en-IN')} kg black out – expected back = this + zinc as per the galvaniser contract` : ' · kanta weight missing – the galvaniser bill cannot be checked until it is added') : '';
    setMsg({ ok: true, text: `${r.data} Split: ${split}${back}.` });
    setPick({});
    setMoveKey(newMoveKey());
    if (direction === 'OUT') {
      setMv(null);
      setPv(null);
      setVehicleNo('');
      setBasis('RM_TRAIL');
    }
    onSaved?.();
  };
  return (
    <div className="grid gap-3 text-sm">
      <div className="flex flex-wrap gap-4">
        <label><input type="radio" checked={direction === 'OUT'} onChange={() => (setDirection('OUT'), setPick({}), setMoveKey(newMoveKey()))} /> Send OUT (ready)</label>
        <label><input type="radio" checked={direction === 'IN'} onChange={() => (setDirection('IN'), setPick({}), setMoveKey(newMoveKey()))} /> Receive IN (sent, not back)</label>
      </div>
      {/* Puja 22-12-2026: same as the order page form – attach the challan copy, OCR fills challan no. / date / galvaniser / weights and the marks (check before saving). */}
      {!readOnly && (
        <CopyUpload
          register="galv"
          orderId={null}
          onRead={(c: CopyResult) => {
            const f = c.fields ?? {};
            setH((x) => ({ ...x, challanNo: f.challanNo ?? x.challanNo, date: f.date ?? x.date, vendorId: f.vendorId ?? x.vendorId, blackWtKg: f.blackWtKg ?? x.blackWtKg, galvWtKg: f.galvWtKg ?? x.galvWtKg }));
            if (f.direction === 'IN' || f.direction === 'OUT') setDirection(f.direction);
            const next: Record<string, string> = {};
            for (const l of c.lines.filter((x) => x.markNo && x.pcs)) {
              const hit = pickRows.filter((r) => r.key.split('|').slice(1).join('|').toUpperCase() === String(l.markNo).toUpperCase());
              if (hit.length === 1) next[hit[0].key] = String(Math.min(l.pcs ?? 0, hit[0].available));
            }
            if (Object.keys(next).length) setPick((p) => ({ ...p, ...next }));
          }}
        />
      )}
      <MaterialPicker rows={pickRows} value={pick} onChange={setPick} availableLabel={direction === 'OUT' ? 'Ready to send' : 'With galvaniser'} />
      {direction === 'OUT' && held.length > 0 && (
        <details className="rounded border border-amber-200 bg-amber-50 p-2 text-xs" open={held.length <= 5}>
          <summary className="cursor-pointer font-semibold text-amber-900">Held back from galvanising OUT – {held.length} mark(s), with the reason and what clears it</summary>
          <ul className="mt-1 list-disc pl-5">
            {held.flatMap((r) =>
              (r.reasons ?? []).map((x, i) => (
                <li key={`${r.orderId}|${r.markNo}|${i}`}>
                  <a className="font-semibold text-blue-700 underline" href={`/orders/${r.orderId}?tab=qa`}>{worksOrderNo(r.orderId)}</a> · {r.markNo}: {x.text} <span className="text-slate-600">To clear: {x.clears}</span>
                </li>
              )),
            )}
          </ul>
        </details>
      )}
      {!readOnly && direction === 'OUT' && (
        <>
          <div className="flex flex-wrap gap-2">
            <input type="date" className={field} value={h.date} onChange={(e) => setH({ ...h, date: e.target.value })} />
            <select className={field} value={h.vendorId} onChange={(e) => setH({ ...h, vendorId: e.target.value })}>
              <option value="">Galvaniser (rate contract)</option>
              {(data?.vendors ?? []).map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
            </select>
            <input className={`${field} w-36`} placeholder="Vehicle no. (optional)" value={vehicleNo} onChange={(e) => setVehicleNo(e.target.value)} />
            <input className={field} placeholder="Remarks" value={h.remarks} onChange={(e) => setH({ ...h, remarks: e.target.value })} />
          </div>
          {/* Non-Admin lists only galvanisers with a GI rate contract (galvOptionSplit) – say so instead of a silent gap. */}
          <p className="text-[11px] text-slate-500">Only galvanisers with a galvanising rate contract are listed. Galvaniser missing? Its rate contract is added on the vendor master (Purchase / Admin: Vendors › vendor › Rate contracts).</p>
          <KantaSlips stage="GALV_OUT" moveKey={moveKey} onChange={setMv} />
          {pv && <OutWeights pv={pv} basis={basis} setBasis={setBasis} />}
          <div className="flex flex-wrap items-center gap-2">
            <button className="h-9 rounded bg-blue-600 px-3 font-semibold text-white disabled:opacity-50" disabled={busy || !lines.length || !h.vendorId || (basis === 'KANTA' && netKg === null)} onClick={() => void save()}>
              Save OUT – challan from Tally
            </button>
            {(!lines.length || !h.vendorId || (basis === 'KANTA' && netKg === null)) && (
              <span className="text-xs font-semibold text-amber-800">
                To save: {[!lines.length && 'tick a mark and its pieces', !h.vendorId && 'choose the galvaniser', basis === 'KANTA' && netKg === null && 'confirm both kanta slips (or keep the computed kg)'].filter(Boolean).join(' · ')}.
              </span>
            )}
            <span className="text-xs text-slate-500">No challan no. here: the lot shows “Challan pending – from Tally” until the Tally job-work OUT / delivery note is linked. A packing list is made for each order.</span>
          </div>
        </>
      )}
      {!readOnly && direction === 'IN' && (
        <>
          {/* Puja 09-12-2026: kanta slips on the return too – the net fills Galv kg (check it before saving). */}
          <KantaSlips stage="GALV_IN" moveKey={moveKey} onChange={(m) => m.net.state === 'COMPLETE' && m.net.netKg !== null && setH((x) => ({ ...x, galvWtKg: String(m.net.netKg) }))} />
          <div className="flex flex-wrap gap-2">
            <input className={field} placeholder="Challan no. (blank = awaited)" value={h.challanNo} onChange={(e) => setH({ ...h, challanNo: e.target.value })} />
            <input type="date" className={field} value={h.date} onChange={(e) => setH({ ...h, date: e.target.value })} />
            <select className={field} value={h.vendorId} onChange={(e) => setH({ ...h, vendorId: e.target.value })}>
              <option value="">Galvaniser (vendor master)</option>
              {((direction === 'IN' ? data?.vendorsIn : data?.vendors) ?? data?.vendors ?? []).map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
            </select>
            <input className={`${field} w-28`} placeholder="Black kg" inputMode="decimal" value={h.blackWtKg} onChange={(e) => setH({ ...h, blackWtKg: e.target.value })} />
            <input className={`${field} w-28`} placeholder="Galv kg" inputMode="decimal" value={h.galvWtKg} onChange={(e) => setH({ ...h, galvWtKg: e.target.value })} />
            <input className={field} placeholder="Remarks" value={h.remarks} onChange={(e) => setH({ ...h, remarks: e.target.value })} />
            <button className="h-9 rounded bg-blue-600 px-3 font-semibold text-white disabled:opacity-50" disabled={busy || !Object.keys(pick).length || !h.vendorId} onClick={() => void save()}>
              Save IN challan
            </button>
            {(!Object.keys(pick).length || !h.vendorId) && (
              <span className="self-center text-xs font-semibold text-amber-800">
                To save: {[!Object.keys(pick).length && 'tick a mark', !h.vendorId && 'the galvaniser'].filter(Boolean).join(' · ')}.
              </span>
            )}
          </div>
          <p className="text-xs text-slate-500">One challan per order for the ticked marks (same challan no.). IN never more than sent. Weights are taken on the challan when one order is ticked.</p>
        </>
      )}
      {msg && <p className={`text-xs ${msg.ok ? 'text-green-700' : 'text-rose-700'}`}>{msg.text}</p>}
    </div>
  );
}

const kgTxt = (n: number | null | undefined) => (n === null || n === undefined ? '–' : n.toLocaleString('en-IN', { maximumFractionDigits: 3 }));

/** Per mark: pcs, black kg by RM inward backward mapping (or std), source lots; total vs kanta net (Puja 09-12-2026). */
function OutWeights({ pv, basis, setBasis }: { pv: GalvOutPreview; basis: 'RM_TRAIL' | 'KANTA'; setBasis: (b: 'RM_TRAIL' | 'KANTA') => void }) {
  const w = pv.weights;
  const net = pv.movement?.net.state === 'COMPLETE' ? pv.movement.net.netKg : null;
  return (
    <div className="rounded-lg border border-slate-200 p-2 text-xs">
      <b className="text-sm">Black kg of the picked pieces – RM inward backward mapping</b>
      <table className="mt-1 w-full">
        <thead className="bg-slate-50 text-left">
          <tr><th className="p-1">Order (WO)</th><th className="p-1">Mark</th><th className="p-1 text-right">Pcs</th><th className="p-1 text-right">Length mm</th><th className="p-1 text-right">kg/m</th><th className="p-1 text-right">Kg</th><th className="p-1">Source</th></tr>
        </thead>
        <tbody>
          {w.marks.map((m) => (
            <tr key={`${m.orderId}|${m.markNo}`} className="border-t">
              <td className="p-1">{worksOrderNo(m.orderId)}</td>
              <td className="p-1">{m.markNo}</td>
              <td className="p-1 text-right">{m.pieces}</td>
              <td className="p-1 text-right">{m.lengthMm ?? '–'}</td>
              <td className="p-1 text-right">{kgTxt(m.kgPerM)}</td>
              <td className="p-1 text-right font-semibold">{kgTxt(m.kg)}</td>
              <td className={`p-1 ${m.basis === 'RM_TRAIL' ? 'text-slate-700' : 'text-amber-800'}`}>{m.sources}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-1 flex flex-wrap gap-2">
        <span className="rounded bg-slate-100 px-2 py-1">Computed <b>{kgTxt(w.kg)} kg</b>{w.stdOnlyKg ? ` (RM trail ${kgTxt(w.trailKg)} + std ${kgTxt(w.stdOnlyKg)})` : ''}{w.marksWithoutWeight ? ` – ${w.marksWithoutWeight} mark(s) without weight` : ''}</span>
        <span className="rounded bg-slate-100 px-2 py-1">Kanta net <b>{net === null ? 'slip pending' : `${kgTxt(net)} kg`}</b></span>
        <span className={`rounded px-2 py-1 ${pv.check.over ? 'bg-rose-100 text-rose-800' : 'bg-green-50 text-green-800'}`}>{pv.check.text}</span>
      </div>
      <div className="mt-1 flex flex-wrap gap-3">
        <span className="font-semibold">Lot black kg:</span>
        <label><input type="radio" checked={basis === 'RM_TRAIL'} onChange={() => setBasis('RM_TRAIL')} /> Computed (RM trail) {kgTxt(w.kg)} kg</label>
        <label className={net === null ? 'text-slate-400' : ''}><input type="radio" disabled={net === null} checked={basis === 'KANTA'} onChange={() => setBasis('KANTA')} /> Kanta net {net === null ? '(both slips needed)' : `${kgTxt(net)} kg`}</label>
        <span className="text-slate-500">Both are kept on the lot.</span>
      </div>
    </div>
  );
}
