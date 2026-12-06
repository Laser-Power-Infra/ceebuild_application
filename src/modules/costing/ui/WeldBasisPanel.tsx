'use client';

import { useCallback, useEffect, useState } from 'react';
import { docketWeldAction, saveDocketWeldAction } from '@/app/actions/costing';
import type { DocketWeld } from '../server/weld';
import { Badge, card, inr } from './shared';

/**
 * Welding basis of the enquiry (Puja 06-12-2026): welded % (by weight), weld-m and joints per MT. Saved = given by
 * the client / entered; else the pre-fill (client's usual ratio > past orders > safe slab) is shown as "Assumed".
 * Saving also stores the client's usual ratio for the next enquiry. Re-price flags per item (approved BOM vs priced).
 */
export function WeldBasisPanel({ docketId, canEdit, onSaved }: { docketId: number; canEdit: boolean; onSaved?: () => void | Promise<void> }) {
  const [d, setD] = useState<DocketWeld | null>(null);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ weldedPct: '', weldMPerMt: '', jointsPerMt: '', source: 'CLIENT', drawingRef: '', note: '' });
  const load = useCallback(async () => {
    const r = await docketWeldAction(docketId);
    if (!r.success) return setError(r.error);
    setD(r.data);
    const b = r.data.saved ?? r.data.suggestion;
    const s = (v: number | null | undefined) => (v === null || v === undefined ? '' : String(v));
    setForm({
      weldedPct: s(b?.weldedPct),
      weldMPerMt: s(b?.weldMPerMt),
      jointsPerMt: s(b?.jointsPerMt),
      source: r.data.saved?.source === 'ENTERED' ? 'ENTERED' : 'CLIENT',
      drawingRef: r.data.saved?.drawingRef ?? '',
      note: r.data.saved?.note ?? '',
    });
  }, [docketId]);
  useEffect(() => {
    void load();
  }, [load]);
  if (!d) return error ? <div className="text-xs text-rose-800">{error}</div> : null;
  const shown = d.saved ?? d.suggestion;
  const flags = d.reprice.filter((r) => r.flag);
  return (
    <section className={`${card} text-xs`}>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-sm font-semibold text-slate-900">Welding basis</h2>
        {shown ? (
          <Badge tone={d.saved ? 'green' : 'amber'}>{d.saved ? shown.label : `${shown.label}`}</Badge>
        ) : (
          <Badge tone="slate">Not set – no past orders and no safe slab in the Costing Master</Badge>
        )}
        {shown && (
          <span className="text-slate-700">
            {shown.weldedPct}% welded · {shown.weldMPerMt ?? '–'} weld-m / MT · {shown.jointsPerMt ?? '–'} joints / MT
            {d.variationPerM ? ` · variation ₹${inr(d.variationPerM)} per extra weld-m` : ''}
          </span>
        )}
        {flags.length > 0 && <Badge tone="red">Re-price ({flags.length})</Badge>}
      </div>
      <p className="mt-1 text-slate-600">
        Once saved, the costing of every item of this docket costs the welded portion (welding labour, consumables, grinding, extra zinc) and the offer prints the assumption; re-cost
        (Save) the items after a change. Until it is saved nothing is added – the figures above are only the pre-fill. Weld-m per MT of welded steel. {d.weldMNote}
      </p>
      {canEdit && (
        <form
          className="mt-2 flex flex-wrap items-end gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setError('');
            const r = await saveDocketWeldAction(docketId, form);
            setBusy(false);
            if (!r.success) return setError(r.error);
            setMsg(r.data.note);
            await load();
            await onSaved?.();
          }}
        >
          <label className="flex flex-col">
            Welded %
            <input className="h-7 w-20 rounded border border-slate-300 px-1" inputMode="decimal" value={form.weldedPct} onChange={(e) => setForm({ ...form, weldedPct: e.target.value })} />
          </label>
          <label className="flex flex-col">
            Weld-m / MT
            <input className="h-7 w-20 rounded border border-slate-300 px-1" inputMode="decimal" value={form.weldMPerMt} onChange={(e) => setForm({ ...form, weldMPerMt: e.target.value })} />
          </label>
          <label className="flex flex-col">
            Joints / MT
            <input className="h-7 w-20 rounded border border-slate-300 px-1" inputMode="decimal" value={form.jointsPerMt} onChange={(e) => setForm({ ...form, jointsPerMt: e.target.value })} />
          </label>
          <label className="flex flex-col">
            Basis
            <select className="h-7 rounded border border-slate-300 px-1" value={form.source} onChange={(e) => setForm({ ...form, source: e.target.value })}>
              <option value="CLIENT">Given by the client</option>
              <option value="ENTERED">Our assumption (confirmed)</option>
            </select>
          </label>
          <label className="flex flex-col">
            Drawing / BOQ ref
            <input className="h-7 w-40 rounded border border-slate-300 px-1" value={form.drawingRef} onChange={(e) => setForm({ ...form, drawingRef: e.target.value })} />
          </label>
          <label className="flex min-w-[160px] flex-1 flex-col">
            Note
            <input className="h-7 rounded border border-slate-300 px-1" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
          </label>
          <button type="submit" disabled={busy} className="h-7 rounded bg-blue-600 px-3 font-semibold text-white disabled:opacity-40">
            Save basis
          </button>
        </form>
      )}
      {error && <div className="mt-1 text-rose-800">{error}</div>}
      {msg && <div className="mt-1 text-emerald-800">{msg}</div>}
      {d.reprice.length > 0 && (
        <ul className="mt-2 list-disc pl-5">
          {d.reprice.map((r) => (
            <li key={r.itemId} className={r.flag ? 'font-semibold text-rose-800' : 'text-slate-700'}>
              {(r.itemName ?? `item #${r.itemId}`).slice(0, 60)}: priced {r.pricedPct === null ? '– (costed before the welding basis)' : `${r.pricedPct}%`} · BOM {r.bomPct === null ? '– (no BOM weight)' : `${r.bomPct}%`} welded
              {r.flag ? ` – ${r.text}` : ''}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
