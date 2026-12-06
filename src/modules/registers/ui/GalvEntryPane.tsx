'use client';

import { useCallback, useEffect, useState } from 'react';
import { galvReadyAction, saveGalvEntriesAction } from '@/app/actions/registers';
import { AddEntryDialog } from '@/components/hub/AddEntryDialog';
import { MaterialPicker, type PickRow } from '@/components/hub/MaterialPicker';
import type { GalvReadyRow } from '@/modules/registers/server/galvReady';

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
  const pickRows: PickRow[] = rows.map((r) => ({
    key: `${r.orderId}|${r.markNo}`,
    label: <><b>{r.poNumber}</b> · {r.markNo}</>,
    detail: [r.section, r.unitWtKg ? `${r.unitWtKg} kg/pc` : null, direction === 'IN' && r.with ? `with ${r.with}` : null].filter(Boolean).join(' · '),
    search: `${r.poNumber} ${r.markNo} ${r.section ?? ''} ${r.with ?? ''}`,
    available: direction === 'OUT' ? r.readyOut : r.pendingIn,
  }));
  const save = async () => {
    setBusy(true);
    setMsg(null);
    const lines = Object.entries(pick).map(([k, v]) => ({ orderId: Number(k.split('|')[0]), markNo: k.split('|').slice(1).join('|'), pieces: Number(v) }));
    const r = await saveGalvEntriesAction({ direction, ...h, lines });
    setBusy(false);
    if (!r.success) return setMsg({ ok: false, text: r.error });
    setMsg({ ok: true, text: r.data });
    setPick({});
    onSaved?.();
  };
  return (
    <div className="grid gap-3 text-sm">
      <div className="flex flex-wrap gap-4">
        <label><input type="radio" checked={direction === 'OUT'} onChange={() => (setDirection('OUT'), setPick({}))} /> Send OUT (ready, cleared 4.1)</label>
        <label><input type="radio" checked={direction === 'IN'} onChange={() => (setDirection('IN'), setPick({}))} /> Receive IN (sent, not back)</label>
      </div>
      <MaterialPicker rows={pickRows} value={pick} onChange={setPick} availableLabel={direction === 'OUT' ? 'Ready to send' : 'With galvaniser'} />
      {!readOnly && (
        <>
          <div className="flex flex-wrap gap-2">
            <input className={field} placeholder="Challan no." value={h.challanNo} onChange={(e) => setH({ ...h, challanNo: e.target.value })} />
            <input type="date" className={field} value={h.date} onChange={(e) => setH({ ...h, date: e.target.value })} />
            <select className={field} value={h.vendorId} onChange={(e) => setH({ ...h, vendorId: e.target.value })}>
              <option value="">Galvaniser (vendor master)</option>
              {((direction === 'IN' ? data?.vendorsIn : data?.vendors) ?? data?.vendors ?? []).map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
            </select>
            <input className={`${field} w-28`} placeholder="Black kg" inputMode="decimal" value={h.blackWtKg} onChange={(e) => setH({ ...h, blackWtKg: e.target.value })} />
            {direction === 'IN' && <input className={`${field} w-28`} placeholder="Galv kg" inputMode="decimal" value={h.galvWtKg} onChange={(e) => setH({ ...h, galvWtKg: e.target.value })} />}
            <input className={field} placeholder="Remarks" value={h.remarks} onChange={(e) => setH({ ...h, remarks: e.target.value })} />
            <button className="h-9 rounded bg-blue-600 px-3 font-semibold text-white disabled:opacity-50" disabled={busy || !Object.keys(pick).length || !h.challanNo || !h.vendorId} onClick={() => void save()}>
              Save {direction === 'OUT' ? 'OUT challan' : 'IN challan'}
            </button>
          </div>
          <p className="text-xs text-slate-500">One challan per order for the ticked marks (same challan no.). OUT only after release 4.1; IN never more than sent. Weights are taken on the challan when one order is ticked.</p>
        </>
      )}
      {msg && <p className={`text-xs ${msg.ok ? 'text-green-700' : 'text-rose-700'}`}>{msg.text}</p>}
    </div>
  );
}
