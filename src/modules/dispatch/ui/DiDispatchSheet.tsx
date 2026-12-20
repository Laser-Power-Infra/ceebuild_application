'use client';

import { useMemo, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { fieldCls } from '@/components/Modal';
import { clientQtyOf } from '@/lib/dispatch/diGrid';
import { saveDiDispatchAction } from '@/app/actions/diDispatch';

// Dispatch by DI (rule 277, Puja 20-12-2026): DI lines with balance in rows, one column per vehicle; pieces typed per
// line and vehicle; Save makes one dispatch + delivery challan per vehicle.

type Line = { lineNo: number; description: string; uom: string | null; qty: number; sent: number; balance: number; suggested: string | null };
type Mark = { key: string; markNo: string; item: string; section: string | null; lengthMm: number | null; unitWtKg: number | null; balance: number; ready: number | null; hold: boolean };
type Truck = { vehicleNo: string; date: string; transporter: string; lrNo: string; driverMobile: string };

const today = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
const fmt = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 3 });

export function DiDispatchSheet({ diId, lines, marks, canEdit }: { diId: number; lines: Line[]; marks: Mark[]; canEdit: boolean }) {
  const [markOf, setMarkOf] = useState<Record<number, string>>(() => Object.fromEntries(lines.map((l) => [l.lineNo, l.suggested ?? ''])));
  const [trucks, setTrucks] = useState<Truck[]>([{ vehicleNo: '', date: today(), transporter: '', lrNo: '', driverMobile: '' }]);
  const [pcs, setPcs] = useState<Record<string, string>>({}); // `${lineNo}|${truck}`
  const [qty, setQty] = useState<Record<string, string>>({}); // typed qty in the DI unit (overrides the worked-out one)
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const mk = useMemo(() => new Map(marks.map((m) => [m.key, m])), [marks]);

  const cellQty = (l: Line, t: number): number | null => {
    const k = `${l.lineNo}|${t}`;
    if (qty[k]?.trim()) return Number(qty[k]);
    const p = Number(pcs[k]) || 0;
    return p ? clientQtyOf(p, l.uom, mk.get(markOf[l.lineNo]) ?? null) : 0;
  };
  const loaded = (l: Line) => trucks.reduce((s, _t, i) => s + (cellQty(l, i) ?? 0), 0);

  const save = async () => {
    setBusy(true);
    setMsg(null);
    const win = trucks.map(() => window.open('', '_blank'));
    const payload = trucks.map((t, i) => ({ ...t, cells: lines.map((l) => ({ lineNo: l.lineNo, markKey: markOf[l.lineNo] ?? '', pieces: Number(pcs[`${l.lineNo}|${i}`]) || 0, clientQty: qty[`${l.lineNo}|${i}`]?.trim() ? Number(qty[`${l.lineNo}|${i}`]) : null })) }));
    const r = await saveDiDispatchAction(diId, payload);
    setBusy(false);
    if (!r.success) {
      win.forEach((w) => w?.close());
      setMsg({ ok: false, text: r.error });
      return;
    }
    r.data.dispatches.forEach((d, i) => {
      const w = win[i];
      if (w) w.location.href = `/api/dispatch/challan?id=${d.id}&print=1`;
    });
    win.slice(r.data.dispatches.length).forEach((w) => w?.close());
    setMsg({ ok: true, text: `Entry ${r.data.entryNo} saved: ${r.data.dispatches.map((d) => `${d.vehicleNo} – challan ${d.challanNo ?? '–'}`).join(' · ')}${r.data.dispatches.some((d) => d.warning) ? `. Check: ${r.data.dispatches.map((d) => d.warning).filter(Boolean).join(' ')}` : ''}` });
    setPcs({});
    setQty({});
    setTimeout(() => window.location.reload(), 4000);
  };

  const setT = (i: number, k: keyof Truck, v: string) => setTrucks((s) => s.map((t, j) => (j === i ? { ...t, [k]: v } : t)));

  return (
    <div className="space-y-3">
      <div className="overflow-x-auto rounded border">
        <table className="min-w-full text-sm">
          <thead className="bg-slate-50 text-left text-xs text-slate-600">
            <tr>
              <th className="p-2">DI line</th>
              <th className="p-2">Item (as per DI)</th>
              <th className="p-2 text-right">DI qty</th>
              <th className="p-2 text-right">Sent</th>
              <th className="p-2 text-right">Balance</th>
              <th className="p-2">Mark</th>
              {trucks.map((t, i) => (
                <th key={i} className="min-w-[11rem] p-2 align-top">
                  <div className="flex items-center gap-1">
                    <input className={fieldCls} placeholder="Vehicle no" value={t.vehicleNo} onChange={(e) => setT(i, 'vehicleNo', e.target.value.toUpperCase())} />
                    {trucks.length > 1 && (
                      <button type="button" title="Remove vehicle" onClick={() => setTrucks((s) => s.filter((_x, j) => j !== i))}>
                        <Trash2 className="h-4 w-4 text-rose-600" />
                      </button>
                    )}
                  </div>
                  <input type="date" className={`${fieldCls} mt-1`} value={t.date} onChange={(e) => setT(i, 'date', e.target.value)} />
                  <input className={`${fieldCls} mt-1`} placeholder="Transporter" value={t.transporter} onChange={(e) => setT(i, 'transporter', e.target.value)} />
                  <div className="mt-1 flex gap-1">
                    <input className={fieldCls} placeholder="LR no" value={t.lrNo} onChange={(e) => setT(i, 'lrNo', e.target.value)} />
                    <input className={fieldCls} placeholder="Driver mobile" value={t.driverMobile} onChange={(e) => setT(i, 'driverMobile', e.target.value)} />
                  </div>
                </th>
              ))}
              <th className="p-2 text-right">Left after</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => {
              const m = mk.get(markOf[l.lineNo]);
              const left = l.balance - loaded(l);
              return (
                <tr key={l.lineNo} className="border-t align-top">
                  <td className="p-2">{l.lineNo}</td>
                  <td className="max-w-[18rem] p-2">{l.description}</td>
                  <td className="p-2 text-right">{fmt(l.qty)} {l.uom}</td>
                  <td className="p-2 text-right">{fmt(l.sent)}</td>
                  <td className="p-2 text-right font-medium">{fmt(l.balance)}</td>
                  <td className="p-2">
                    <select className={fieldCls} value={markOf[l.lineNo] ?? ''} onChange={(e) => setMarkOf((s) => ({ ...s, [l.lineNo]: e.target.value }))}>
                      <option value="">— choose mark —</option>
                      {marks.map((x) => (
                        <option key={x.key} value={x.key} disabled={x.hold}>
                          {x.key} · {x.item} · bal {x.balance}{x.ready !== null ? ` · ready ${x.ready}` : ''}{x.hold ? ' · ON HOLD' : ''}
                        </option>
                      ))}
                    </select>
                    {m && <div className="mt-1 text-xs text-slate-500">{[m.section, m.lengthMm ? `${m.lengthMm} mm` : null, m.unitWtKg ? `${m.unitWtKg} kg/pc` : null].filter(Boolean).join(' · ')}</div>}
                  </td>
                  {trucks.map((_t, i) => {
                    const k = `${l.lineNo}|${i}`;
                    const q = cellQty(l, i);
                    return (
                      <td key={i} className="p-2">
                        <input className={fieldCls} inputMode="numeric" placeholder="pcs" value={pcs[k] ?? ''} disabled={!canEdit || l.balance <= 0} onChange={(e) => setPcs((s) => ({ ...s, [k]: e.target.value.replace(/[^0-9]/g, '') }))} />
                        {(Number(pcs[k]) || 0) > 0 && (
                          <input className={`${fieldCls} mt-1`} inputMode="decimal" placeholder={q === null ? `qty in ${l.uom ?? 'DI unit'}` : `${fmt(q)} ${l.uom ?? ''}`} value={qty[k] ?? ''} onChange={(e) => setQty((s) => ({ ...s, [k]: e.target.value }))} title="Qty in the DI unit – blank = worked out from the pieces" />
                        )}
                      </td>
                    );
                  })}
                  <td className={`p-2 text-right ${left < -1e-6 ? 'font-semibold text-rose-700' : ''}`}>{fmt(left)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {canEdit && (
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" onClick={() => setTrucks((s) => [...s, { vehicleNo: '', date: s[s.length - 1]?.date ?? today(), transporter: '', lrNo: '', driverMobile: '' }])}>
            <Plus className="mr-1 h-4 w-4" /> Add vehicle
          </Button>
          <Button type="button" disabled={busy} onClick={save}>
            {busy ? 'Saving…' : 'Save entry (one challan per vehicle)'}
          </Button>
        </div>
      )}
      {msg && <p className={`text-sm ${msg.ok ? 'text-emerald-700' : 'text-rose-700'}`}>{msg.text}</p>}
    </div>
  );
}
