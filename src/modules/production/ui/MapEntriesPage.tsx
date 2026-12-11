'use client';

import { useCallback, useEffect, useState } from 'react';
import { autoMapEntriesAction, mapManualEntryAction, unmappedEntriesAction } from '@/app/actions/dailyPlan';
import { can } from '@/lib/auth/permissions';
import type { UnmappedEntry } from '../dailyPlanTypes';
import { KantaRecordCell } from '@/modules/factory/ui/KantaSlips';
import { maskOrderRefs, worksOrderNo } from '@/lib/orders/worksOrder';

// "Other / Manual – to be mapped" (Puja 30-11 msg 3, interim rule): entries typed with order + mark +
// length before the order's BOM / card was in the app. Each is assigned to a released card line (booked
// like an entry: made / balance per stage) or to a BOM mark of the order (booked to the order / mark).
// Never left unmapped: the count is shown on Production Entry and the entry list.

export function MapEntriesPage({ role, showOldEntries = true }: { role: string; showOldEntries?: boolean }) {
  const canEdit = can(role, 'production.edit');
  const [rows, setRows] = useState<UnmappedEntry[]>([]);
  const [pick, setPick] = useState<Record<number, string>>({});
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => void unmappedEntriesAction(null).then((r) => (r.success ? setRows(r.data) : setMsg({ ok: false, text: r.error }))), []);
  useEffect(load, [load]);

  const map = async (e: UnmappedEntry) => {
    const v = pick[e.id] ?? (e.cardLines[0] ? `C${e.cardLines[0].cardLineId}` : e.bomLines.find((b) => b.suggested) ? `B${e.bomLines.find((b) => b.suggested)!.bomLineId}` : '');
    if (!v) return setMsg({ ok: false, text: `#${e.id}: choose the card line or the BOM mark.` });
    setBusy(true);
    const r = await mapManualEntryAction({ entryId: e.id, ...(v.startsWith('C') ? { cardLineId: Number(v.slice(1)) } : { bomLineId: Number(v.slice(1)) }) });
    setBusy(false);
    setMsg(r.success ? { ok: true, text: `#${e.id} ${r.data.note}.` } : { ok: false, text: r.error });
    if (r.success) load();
  };

  return (
    <div className="mx-auto max-w-6xl space-y-3 p-3 text-slate-900">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="mr-auto text-xl font-bold">Manual entries – to be mapped ({rows.length})</h1>
        {rows.length > 0 && (
          <button
            className="h-9 rounded bg-blue-600 px-3 text-sm font-semibold text-white disabled:opacity-50"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              const r = await autoMapEntriesAction();
              setBusy(false);
              setMsg(r.success ? { ok: true, text: `Auto-mapped ${r.data.mapped}; ${r.data.left} left for a decision.${r.data.notes.length ? ` ${r.data.notes.slice(0, 6).join(' ')}` : ''}` } : { ok: false, text: r.error });
              load();
            }}
          >
            Auto-map all confident
          </button>
        )}
        <a className="text-sm text-blue-700 underline" href="/production/daily">Production Entry</a>
        <a className="text-sm text-blue-700 underline" href="/production/daily/list">Entry list</a>
        {showOldEntries && <a className="text-sm text-blue-700 underline" href="/production/daily/old">Earlier entries (own mapping)</a>}
      </div>
      {msg && <div className={`rounded p-2 text-sm ${msg.ok ? 'bg-green-50 text-green-800' : 'bg-red-50 text-red-800'}`}>{msg.text}</div>}
      {rows.length === 0 && <p className="text-sm text-slate-500">Nothing to map.</p>}
      {rows.map((e) => (
        <div key={e.id} className="rounded border bg-white p-3 text-sm">
          <div className="flex flex-wrap gap-x-3">
            <b>#{e.id}</b>
            <span>{e.date} shift {e.shift ?? '–'}</span>
            <span>{e.machineCode} · {e.operation}</span>
            <span className="font-semibold">{e.orderId ? worksOrderNo(e.orderId) : 'no order'}</span>
            <span>mark <b>{e.manualMarkNo ?? '–'}</b> · {e.lengthMm ?? '–'} mm · {e.sectionKey ?? ''}</span>
            <span><b>{e.qty}</b> pcs</span>
            <span className="text-slate-500">{e.operatorName ? `operator ${e.operatorName} · ` : ''}by {e.enteredBy}</span>
            {e.photoKey && <a className="text-blue-700 underline" href={`/api/attachments/${encodeURIComponent(e.photoKey)}`} target="_blank" rel="noreferrer">photo</a>}
            {/* Rule 218: the entry's kanta slips next to its photo (+ attach later). */}
            <KantaRecordCell stage="PRODUCTION" refKind="PRODUCTION_ENTRY" refId={e.id} canEdit={can(role, 'productionEntry.edit')} title={`Kanta slips – entry #${e.id}`} />
          </div>
          {e.remark && <div className="text-xs text-slate-600">{maskOrderRefs(e.remark, { poNumber: e.poNumber }, e.orderId) /* party-ok: a typed PO is shown as the WO no. */}</div>}
          {e.suggestion && <div className="text-xs text-blue-800">BOM: {e.suggestion}</div>}
          {e.orderId && !e.bomLoaded && <div className="text-xs font-semibold text-amber-700">BOM of {worksOrderNo(e.orderId)} not loaded yet – load it, then map.</div>}
          {canEdit && (e.cardLines.length > 0 || e.bomLines.length > 0) && (
            <div className="mt-2 flex flex-wrap gap-2">
              <select className="h-10 min-w-0 flex-1 rounded border px-2" value={pick[e.id] ?? ''} onChange={(x) => setPick((p) => ({ ...p, [e.id]: x.target.value }))}>
                <option value="">{e.cardLines[0] ? 'Best match: card line below' : 'Choose'}</option>
                {e.cardLines.length > 0 && (
                  <optgroup label="Card line (released) – booked on the card">
                    {e.cardLines.map((c) => <option key={c.cardLineId} value={`C${c.cardLineId}`}>{c.cardNo} · {worksOrderNo(c.orderId)} · {c.markNo} · {c.sectionLabel} {c.cutLengthMm} mm · planned {c.planned} ({c.why})</option>)}
                  </optgroup>
                )}
                {e.bomLines.length > 0 && (
                  <optgroup label="BOM mark (no card) – booked to the order / mark">
                    {e.bomLines.map((b) => <option key={b.bomLineId} value={`B${b.bomLineId}`}>{b.suggested ? '★ ' : ''}{b.markNo} · {b.section} {b.lengthMm} mm · BOM qty {b.qty}</option>)}
                  </optgroup>
                )}
              </select>
              <button className="h-10 rounded bg-blue-600 px-4 font-semibold text-white disabled:opacity-50" disabled={busy} onClick={() => void map(e)}>Map</button>
            </div>
          )}
          {canEdit && e.cardLines.length === 0 && e.bomLines.length === 0 && <div className="mt-1 text-xs text-slate-500">No card line / BOM mark matches yet (order, mark, length, operation).</div>}
        </div>
      ))}
    </div>
  );
}
