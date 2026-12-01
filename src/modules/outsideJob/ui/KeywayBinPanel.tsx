'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { addToKeywayBinAction, keywayBinAction, saveKeywayChallanAction } from '@/app/actions/outsideJob';
import { card, cellInput, td, th } from '@/modules/costing/ui/shared';
import type { KeywayBin } from '../types';

// Square bar – keyway (G.M. Dalui) bin (Puja 01-12-2026): square bar cut pieces / short ends are never
// scrap and never in a scrap sale; they leave the bin only on a challan to the G.M. Dalui unit.

const today = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
const kg = (v: number | null) => (v === null ? '–' : v.toLocaleString('en-IN', { maximumFractionDigits: 2 }));

export function KeywayBinPanel({ canEdit }: { canEdit: boolean }) {
  const [bin, setBin] = useState<KeywayBin | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [add, setAdd] = useState({ section: '', lengthMm: '', pieces: '', source: 'SEPARATED_FROM_SCRAP', note: '' });
  const [out, setOut] = useState<Record<string, string>>({});
  const [ch, setCh] = useState({ date: today(), vehicleNo: '', remarks: '' });
  const [showMoves, setShowMoves] = useState(false);
  const load = useCallback(() => void keywayBinAction().then((r) => (r.success ? setBin(r.data) : setMsg({ ok: false, text: r.error }))), []);
  useEffect(load, [load]);

  const addIn = async () => {
    const r = await addToKeywayBinAction(add);
    if (!r.success) return setMsg({ ok: false, text: r.error });
    setMsg({ ok: true, text: `${add.pieces} piece(s) of ${r.data.label} added to the bin.` });
    setAdd({ section: '', lengthMm: '', pieces: '', source: add.source, note: '' });
    load();
  };
  const sendOut = async () => {
    const lines = Object.entries(out).filter(([, v]) => Number(v) > 0).map(([sectionKey, pieces]) => ({ sectionKey, pieces: Number(pieces) }));
    const r = await saveKeywayChallanAction({ ...ch, lines });
    if (!r.success) return setMsg({ ok: false, text: r.error });
    setMsg({ ok: true, text: `Challan ${r.data.challanNo} saved.` });
    setOut({});
    window.open(`/api/production/outside/pdf?challan=${r.data.id}`, '_blank');
    load();
  };

  return (
    <section className={`${card} border-violet-300`}>
      <div className="mb-2 flex flex-wrap items-baseline gap-2">
        <h2 className="text-sm font-semibold text-violet-900">{bin?.label ?? 'Square bar – keyway (G.M. Dalui)'} bin</h2>
        <span className="text-xs text-slate-700">
          Square bar cut pieces (any size, short ends) are never scrap and never in a scrap sale – sent only on a challan to {bin?.partyName ?? 'the G.M. Dalui unit'}.
        </span>
        <b className="ml-auto text-sm">Balance: {bin?.totalPieces ?? 0} pcs · {kg(bin?.totalKg ?? 0)} kg</b>
      </div>
      {msg && <p className={`mb-2 text-xs ${msg.ok ? 'text-green-800' : 'text-rose-800'}`}>{msg.text}</p>}
      <table className="w-full border-collapse">
        <thead>
          <tr>
            <th className={th}>Section</th>
            <th className={th}>Pieces in bin</th>
            <th className={th}>Kg</th>
            {canEdit && <th className={th}>Send now (pcs)</th>}
          </tr>
        </thead>
        <tbody>
          {bin?.rows.map((r) => (
            <tr key={r.sectionKey}>
              <td className={td}>{r.sectionLabel}</td>
              <td className={td}>{r.pieces}</td>
              <td className={td}>{kg(r.kg)}</td>
              {canEdit && (
                <td className={td}>
                  <input className={`${cellInput} w-24`} inputMode="numeric" value={out[r.sectionKey] ?? ''} onChange={(e) => setOut({ ...out, [r.sectionKey]: e.target.value.replace(/\D/g, '') })} />
                </td>
              )}
            </tr>
          ))}
          {bin && !bin.rows.length && (
            <tr>
              <td className={td} colSpan={4}>Bin empty.</td>
            </tr>
          )}
        </tbody>
      </table>
      {canEdit && (
        <div className="mt-3 grid gap-3 lg:grid-cols-2">
          <div className="rounded border border-slate-200 p-2">
            <b className="text-xs">Challan to G.M. Dalui (the only way out of the bin)</b>
            <div className="mt-1 grid grid-cols-3 gap-2">
              <input type="date" className={cellInput} value={ch.date} onChange={(e) => setCh({ ...ch, date: e.target.value })} />
              <input className={cellInput} placeholder="Vehicle no." value={ch.vehicleNo} onChange={(e) => setCh({ ...ch, vehicleNo: e.target.value })} />
              <input className={cellInput} placeholder="Remarks" value={ch.remarks} onChange={(e) => setCh({ ...ch, remarks: e.target.value })} />
            </div>
            <Button size="sm" className="mt-2" disabled={!Object.values(out).some((v) => Number(v) > 0)} onClick={() => void sendOut()}>Save challan + print</Button>
          </div>
          <div className="rounded border border-slate-200 p-2">
            <b className="text-xs">Put pieces into the bin (e.g. separated out of the scrap area)</b>
            <div className="mt-1 grid grid-cols-2 gap-2 sm:grid-cols-5">
              <input className={`${cellInput} sm:col-span-2`} placeholder="Section, e.g. SQ BAR 12" value={add.section} onChange={(e) => setAdd({ ...add, section: e.target.value })} />
              <input className={cellInput} placeholder="Length mm (opt.)" value={add.lengthMm} onChange={(e) => setAdd({ ...add, lengthMm: e.target.value.replace(/\D/g, '') })} />
              <input className={cellInput} placeholder="Pieces" value={add.pieces} onChange={(e) => setAdd({ ...add, pieces: e.target.value.replace(/\D/g, '') })} />
              <select className={cellInput} value={add.source} onChange={(e) => setAdd({ ...add, source: e.target.value })}>
                <option value="SEPARATED_FROM_SCRAP">From scrap area</option>
                <option value="MANUAL">Other</option>
              </select>
              <input className={`${cellInput} sm:col-span-4`} placeholder="Note" value={add.note} onChange={(e) => setAdd({ ...add, note: e.target.value })} />
              <Button size="sm" disabled={!add.section || !add.pieces} onClick={() => void addIn()}>Add</Button>
            </div>
          </div>
        </div>
      )}
      <button className="mt-2 text-xs text-blue-700 underline" onClick={() => setShowMoves(!showMoves)}>{showMoves ? 'Hide' : 'Show'} bin movements</button>
      {showMoves && (
        <table className="mt-1 w-full border-collapse">
          <thead>
            <tr>
              {['When', 'In / out', 'Section', 'Length', 'Pcs', 'Kg', 'From / to', 'Ref', 'By'].map((h) => <th key={h} className={th}>{h}</th>)}
            </tr>
          </thead>
          <tbody>
            {bin?.moves.map((m) => (
              <tr key={m.id}>
                <td className={td}>{new Date(m.at).toLocaleString('en-IN')}</td>
                <td className={td}>{m.direction}</td>
                <td className={td}>{m.sectionLabel ?? m.sectionKey}</td>
                <td className={td}>{m.lengthMm ?? '–'}</td>
                <td className={td}>{m.pieces}</td>
                <td className={td}>{kg(m.kg)}</td>
                <td className={td}>{m.source}</td>
                <td className={td}>{m.challanNo ? <a className="text-blue-700 underline" href={`/api/production/outside/pdf?challanNo=${encodeURIComponent(m.challanNo)}`} target="_blank" rel="noreferrer">{m.challanNo}</a> : m.ref}</td>
                <td className={td}>{m.by}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
