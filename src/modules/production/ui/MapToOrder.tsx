'use client';

import { useEffect, useState } from 'react';
import { decideFlagMappingAction, flagMapDataAction, freeCutStockAction, mapFlagAction } from '@/app/actions/dailyPlan';

type Data = Extract<Awaited<ReturnType<typeof flagMapDataAction>>, { success: true }>['data'];
type Free = Extract<Awaited<ReturnType<typeof freeCutStockAction>>, { success: true }>['data'];

const fld = 'h-8 rounded border border-slate-300 px-2 text-xs';

/**
 * "Map to order" (Puja 05-12-2026): pieces cut outside / beyond a card are short supply of an order. Pick the order
 * (search by order no., client or state – suggested lines first: same section + cut length with a pending balance,
 * short-supply orders on top), split the pcs over several lines, save. Within Puja's rules it is booked at once
 * ("Auto – within Puja rules"); a mismatch waits for Admin; the rest stays "cut – free".
 */
export function MapToOrderButton({ exceptionId, label = 'Map to order', onDone }: { exceptionId: number; label?: string; onDone: (msg: string) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className="rounded bg-blue-700 px-2 py-0.5 text-[11px] font-semibold text-white" onClick={() => setOpen(true)}>
        {label}
      </button>
      {open && <MapDialog exceptionId={exceptionId} onClose={() => setOpen(false)} onDone={(m) => { setOpen(false); onDone(m); }} />}
    </>
  );
}

function MapDialog({ exceptionId, onClose, onDone }: { exceptionId: number; onClose: () => void; onDone: (msg: string) => void }) {
  const [q, setQ] = useState('');
  const [d, setD] = useState<Data | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [pcs, setPcs] = useState<Record<number, string>>({});

  useEffect(() => {
    const t = setTimeout(() => {
      void flagMapDataAction(exceptionId, q).then((r) => {
        if (!r.success) return setErr(r.error);
        setD(r.data);
        // First suggested line gets the flagged pcs by default.
        setPcs((p) => (Object.keys(p).length || !r.data.lines[0] || r.data.lines[0].rank > 1 ? p : { [r.data.lines[0].bomPieceId]: String(Math.min(r.data.free, r.data.lines[0].balance || r.data.free)) }));
      });
    }, 250);
    return () => clearTimeout(t);
  }, [exceptionId, q]);

  const parts = Object.entries(pcs).map(([k, v]) => ({ bomPieceId: Number(k), pieces: Number(v) })).filter((p) => p.pieces > 0);
  const sum = parts.reduce((t, p) => t + p.pieces, 0);
  const save = async () => {
    setBusy(true);
    setErr('');
    try {
      const r = await mapFlagAction(exceptionId, parts);
      if (r.success) onDone(r.data);
      else setErr(r.error);
    } catch {
      setErr('Not saved – the server did not answer. Try again.');
    } finally {
      setBusy(false);
    }
  };
  const RANK = ['same size, short supply', 'same size, pending', 'same section, pending', 'same section', 'other'];
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-auto bg-black/40 p-4" role="dialog" aria-modal="true" aria-label="Map to order">
      <div className="w-full max-w-4xl rounded-lg bg-white p-4 text-sm shadow-xl">
        <div className="mb-2 flex items-center justify-between">
          <h3 className="font-semibold">Map to order – flag #{exceptionId}</h3>
          <button className="text-slate-500" onClick={onClose} aria-label="Close">✕</button>
        </div>
        {!d && !err && <p className="text-slate-500">Loading…</p>}
        {err && <p className="text-rose-700">{err}</p>}
        {d && (
          <>
            {!d.setUp && <p className="mb-2 text-rose-700">Not set up on the server yet (migration 20261207170000_flag_allocations).</p>}
            <p className="mb-2 text-xs text-slate-600">
              {d.flag.machineCode} · {d.flag.operation} · <b>{d.flag.sectionKey ?? '–'} {d.flag.lengthMm ? `${d.flag.lengthMm} mm` : ''}</b> · {d.flag.pieces} pcs cut · <b>{d.free} free</b>
              {d.allocations.length > 0 && <> · mapped: {d.allocations.map((a) => `${a.poNumber ?? a.orderId} ${a.markNo} ×${a.pieces} (${a.status === 'AUTO' ? 'auto' : a.status === 'PENDING_ADMIN' ? 'waits for Admin' : a.status.toLowerCase()})`).join(', ')}</>}
            </p>
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search order no., client or state (e.g. Assam)" className={`${fld} mb-2 w-80`} />
            <div className="max-h-[50vh] overflow-auto rounded border">
              <table className="w-full text-xs">
                <thead className="sticky top-0 bg-slate-50 text-left">
                  <tr>{['Order', 'Client / state', 'Mark', 'Section', 'Cut length', 'BOM qty', 'Cut', 'Pending', 'Match', 'Pcs to map'].map((h) => <th key={h} className="p-1">{h}</th>)}</tr>
                </thead>
                <tbody>
                  {d.lines.map((l) => (
                    <tr key={l.bomPieceId} className={`border-t ${l.rank <= 1 ? 'bg-green-50' : ''}`}>
                      <td className="p-1"><b>{l.poNumber}</b>{l.shortSupply && <span className="ml-1 rounded bg-amber-100 px-1 text-amber-800">short supply</span>}</td>
                      <td className="max-w-[14rem] p-1">{l.client ?? '–'}{l.state ? ` · ${l.state}` : ''}</td>
                      <td className="p-1">{l.markNo}</td>
                      <td className="p-1">{l.sectionKey ?? '–'}</td>
                      <td className="p-1">{l.lengthMm ?? '–'}</td>
                      <td className="p-1">{l.totalQty}</td>
                      <td className="p-1">{l.cut}</td>
                      <td className="p-1 font-semibold">{l.balance}</td>
                      <td className="p-1 text-slate-500">{RANK[l.rank]}</td>
                      <td className="p-1">
                        <input type="number" min={0} className={`${fld} w-20`} value={pcs[l.bomPieceId] ?? ''} onChange={(e) => setPcs({ ...pcs, [l.bomPieceId]: e.target.value })} aria-label={`Pieces for ${l.poNumber} ${l.markNo}`} />
                      </td>
                    </tr>
                  ))}
                  {!d.lines.length && <tr><td colSpan={10} className="p-2 text-slate-500">No matching order line – search by order no., client or state.</td></tr>}
                </tbody>
              </table>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <span className="text-xs">{sum} of {d.free} free pcs chosen{d.free - sum > 0 ? ` · ${d.free - sum} stay cut – free` : ''}</span>
              <span className="flex-1" />
              <button className="h-8 rounded border px-3 text-xs" onClick={onClose}>Cancel</button>
              <button className="h-8 rounded bg-blue-700 px-3 text-xs font-semibold text-white disabled:opacity-50" disabled={busy || !sum || sum > d.free || !d.setUp} onClick={() => void save()}>
                {busy ? 'Saving…' : 'Save mapping'}
              </button>
            </div>
            <p className="mt-2 text-[11px] text-slate-500">Same section, same cut length and within the pending balance = booked on the order at once (&quot;Auto – within Puja rules&quot;). Anything else waits for Admin. Pieces not mapped stay &quot;cut – free&quot; and can be mapped later.</p>
          </>
        )}
      </div>
    </div>
  );
}

/** Cut – free stock (map later) and mappings waiting for Admin (Approve / Reject with remark). */
export function FreeCutPanel({ admin, onDone }: { admin: boolean; onDone: (msg: string) => void }) {
  const [d, setD] = useState<Free | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    void freeCutStockAction().then((r) => r.success && setD(r.data));
  }, [tick]);
  if (!d || !d.setUp || (!d.free.length && !d.pending.length)) return null;
  const done = (m: string) => {
    setTick((t) => t + 1);
    onDone(m);
  };
  return (
    <div className="mt-4 grid gap-3">
      {d.pending.length > 0 && (
        <div>
          <h3 className="mb-1 font-semibold">Mappings waiting for Admin (outside Puja&apos;s rules)</h3>
          <table className="w-full text-xs">
            <tbody>
              {d.pending.map((a) => (
                <tr key={a.id} className="border-t">
                  <td className="p-1">flag #{a.exceptionId}</td>
                  <td>{a.poNumber ?? a.orderId} · {a.markNo} × {a.pieces}</td>
                  <td className="text-amber-700">{a.ruleNote}</td>
                  <td>{a.createdByName}</td>
                  <td>
                    {admin && (
                      <>
                        <button className="mr-2 text-green-700 underline" onClick={() => void decideFlagMappingAction(a.id, true, '').then((r) => done(r.success ? r.data : r.error))}>Approve</button>
                        <button className="text-rose-700 underline" onClick={() => { const n = prompt('Reason for rejecting'); if (n) void decideFlagMappingAction(a.id, false, n).then((r) => done(r.success ? r.data : r.error)); }}>Reject</button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {d.free.length > 0 && (
        <div>
          <h3 className="mb-1 font-semibold">Cut – free stock (not mapped yet)</h3>
          <table className="w-full text-xs">
            <tbody>
              {d.free.map((x) => (
                <tr key={x.id} className="border-t">
                  <td className="p-1">{new Date(x.createdAt).toLocaleDateString('en-IN')}</td>
                  <td>flag #{x.id} · {x.machineCode}</td>
                  <td>{x.sectionKey ?? '–'} {x.lengthMm ? `${x.lengthMm} mm` : ''}</td>
                  <td className="font-semibold">{x.free} pcs free</td>
                  <td><MapToOrderButton exceptionId={x.id} onDone={done} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
