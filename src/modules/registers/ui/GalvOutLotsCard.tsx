'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { galvLotTypedChallanAction, galvTallyMatchAction } from '@/app/actions/kantaSlips';
import { KantaSlips } from '@/modules/factory/ui/KantaSlips';

export interface GalvOutLotRow {
  id: number;
  lotNo: string;
  galvaniser: string;
  date: string;
  vehicleNo: string | null;
  rmTrailKg: number | null;
  slipNetKg: number | null;
  blackBasis: string;
  status: 'CHALLAN_PENDING' | 'LINKED' | 'MANUAL' | string;
  statusText: string;
  challanNo: string | null;
  challanDate: string | null;
  tallyKg: number | null;
  linkSource: string | null;
  linkReason: string | null;
  match: 'LINK' | 'UNCLEAR' | 'NONE' | null;
  matchWhy: string | null;
  fixHref: string | null;
  moveKey: string | null;
  slipComplete: boolean;
}

const kg = (n: number | null) => (n === null ? '–' : n.toLocaleString('en-IN', { maximumFractionDigits: 3 }));
const dmy = (s: string | null) => (s ? s.split('-').reverse().join('-') : '–');
const diff = (a: number | null, b: number | null) => (a !== null && b !== null && b > 0 ? `${a - b > 0 ? '+' : ''}${Math.round(((a - b) / b) * 10000) / 100} %` : null);

/**
 * Galvanising OUT lots saved with kanta slips (Puja 09-12-2026): "Challan pending – from Tally" (amber) until the Tally
 * job-work OUT / delivery note is linked (auto, or Fix when several fit); Admin may type the challan no. with a reason.
 * Slips can still be added / confirmed here; the lot's net updates when both are confirmed.
 */
export function GalvOutLotsCard({ rows, canEdit, admin, tallyNote }: { rows: GalvOutLotRow[]; canEdit: boolean; admin: boolean; tallyNote: string }) {
  const router = useRouter();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<number | null>(null);
  const [typed, setTyped] = useState<{ lot: number; challanNo: string; date: string; kg: string; reason: string } | null>(null);
  const run = async (p: Promise<{ success: true; data: string } | { success: false; error: string }>) => {
    setBusy(true);
    const r = await p;
    setBusy(false);
    setMsg(r.success ? { ok: true, text: r.data } : { ok: false, text: r.error });
    if (r.success) router.refresh();
  };
  const pending = rows.filter((r) => r.status === 'CHALLAN_PENDING').length;
  return (
    <section id="galv-out-lots" className="m-3 rounded-lg border border-slate-200 bg-white p-3 text-sm">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <h2 className="mr-auto text-sm font-bold">Galvanising OUT lots – kanta slips, challan from Tally</h2>
        {pending > 0 && <span className="rounded bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900">{pending} challan pending – from Tally</span>}
        {canEdit && <button disabled={busy} onClick={() => void run(galvTallyMatchAction())} className="h-8 rounded border border-slate-300 bg-white px-2 text-xs font-semibold disabled:opacity-50">Match Tally now</button>}
      </div>
      <p className="mb-2 text-xs text-slate-500">{tallyNote}</p>
      {msg && <p className={`mb-2 text-xs ${msg.ok ? 'text-green-700' : 'text-rose-700'}`}>{msg.text}</p>}
      <table className="w-full text-xs">
        <thead className="bg-slate-50 text-left">
          <tr><th className="p-1">Lot</th><th className="p-1">Date</th><th className="p-1">Galvaniser</th><th className="p-1">Vehicle</th><th className="p-1 text-right">Computed kg</th><th className="p-1 text-right">Kanta net</th><th className="p-1 text-right">Tally kg</th><th className="p-1">Challan</th><th className="p-1" /></tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className="border-t align-top">
              <td className="p-1 font-semibold">{r.lotNo}<div className="font-normal text-slate-500">black = {r.blackBasis === 'KANTA' ? 'kanta net' : 'RM trail'}</div></td>
              <td className="p-1">{dmy(r.date)}</td>
              <td className="p-1">{r.galvaniser}</td>
              <td className="p-1">{r.vehicleNo ?? '–'}</td>
              <td className="p-1 text-right">{kg(r.rmTrailKg)}</td>
              <td className="p-1 text-right">{r.slipComplete ? kg(r.slipNetKg) : <span className="text-amber-800">slip pending</span>}{r.slipComplete && diff(r.slipNetKg, r.rmTrailKg) ? <div className="text-slate-500">{diff(r.slipNetKg, r.rmTrailKg)} vs computed</div> : null}</td>
              <td className="p-1 text-right">{kg(r.tallyKg)}{diff(r.tallyKg, r.slipNetKg ?? r.rmTrailKg) ? <div className="text-slate-500">{diff(r.tallyKg, r.slipNetKg ?? r.rmTrailKg)}</div> : null}</td>
              <td className="p-1">
                {r.status === 'CHALLAN_PENDING' ? (
                  <span className="rounded bg-amber-100 px-1.5 py-0.5 font-semibold text-amber-900">{r.statusText}</span>
                ) : (
                  <span className={`rounded px-1.5 py-0.5 font-semibold ${r.status === 'MANUAL' ? 'bg-blue-100 text-blue-900' : 'bg-green-100 text-green-800'}`}>{r.challanNo} dt {dmy(r.challanDate)}</span>
                )}
                <div className="mt-0.5 text-slate-500">{r.status === 'CHALLAN_PENDING' ? r.matchWhy : `${r.linkSource ?? ''}${r.linkReason ? ` – ${r.linkReason}` : ''}`}</div>
                {r.fixHref && <a href={r.fixHref} className="mt-0.5 inline-block rounded bg-amber-600 px-2 py-0.5 font-semibold text-white">Fix – pick the Tally challan</a>}
              </td>
              <td className="p-1 text-right">
                {r.moveKey && <button className="text-blue-700 underline" onClick={() => setOpen(open === r.id ? null : r.id)}>Kanta slips</button>}
                {admin && <div><button className="text-blue-700 underline" onClick={() => setTyped({ lot: r.id, challanNo: '', date: r.date, kg: '', reason: '' })}>Type challan (Admin)</button></div>}
              </td>
            </tr>
          ))}
          {!rows.length && <tr><td colSpan={9} className="p-1 text-slate-500">No galvanising OUT saved with kanta slips yet.</td></tr>}
        </tbody>
      </table>
      {open !== null && rows.find((r) => r.id === open)?.moveKey && (
        <div className="mt-2">
          <KantaSlips stage="GALV_OUT" moveKey={rows.find((r) => r.id === open)!.moveKey!} canEdit={canEdit} title={`Kanta slips – lot ${rows.find((r) => r.id === open)!.lotNo}`} />
        </div>
      )}
      {typed && (
        <div className="mt-2 flex flex-wrap items-center gap-1 rounded border border-blue-200 bg-blue-50 p-2 text-xs">
          <b>Lot TP-G{typed.lot}: challan typed by Admin</b>
          <input className="h-8 w-32 rounded border px-2" placeholder="Challan no." value={typed.challanNo} onChange={(e) => setTyped({ ...typed, challanNo: e.target.value })} />
          <input type="date" className="h-8 rounded border px-2" value={typed.date} onChange={(e) => setTyped({ ...typed, date: e.target.value })} />
          <input className="h-8 w-28 rounded border px-2" placeholder="Challan kg (optional)" value={typed.kg} onChange={(e) => setTyped({ ...typed, kg: e.target.value })} />
          <input className="h-8 w-64 rounded border px-2" placeholder="Reason (why not from Tally)" value={typed.reason} onChange={(e) => setTyped({ ...typed, reason: e.target.value })} />
          <button disabled={busy || !typed.challanNo || !typed.reason} onClick={() => void run(galvLotTypedChallanAction(typed.lot, typed)).then(() => setTyped(null))} className="h-8 rounded bg-blue-600 px-2 font-semibold text-white disabled:opacity-50">Save</button>
          <button onClick={() => setTyped(null)} className="h-8 rounded border px-2">Cancel</button>
        </div>
      )}
    </section>
  );
}
