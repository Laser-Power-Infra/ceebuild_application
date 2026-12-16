'use client';

import { useMemo, useState } from 'react';
import { BomChip } from '@/components/BomChip';
import { useRouter } from 'next/navigation';
import { mapManualEntryAction } from '@/app/actions/dailyPlan';
import { EntryDeleteBanner, EntryDeleteCell, useEntryDeleteStates } from '@/modules/stores/ui/EntryDelete';
import { AddEntryDialog } from './AddEntryDialog';
import { NO_LOG_FILTER, filterLog, type EntryLogFilter, type EntryLogRow } from '@/lib/ui/entryLog';

// "Entries done and what the app mapped them to" (user 05-12-2026): one row per entry, filters in one row, "x of y
// entries · pcs · kg", headers re-sort (default newest first). To-be-mapped rows: [Map now] (pick order → part / mark,
// recorded in the audit trail). Production entries: Request delete (maker / head / Admin) → Admin approves; Admin's
// direct delete is a soft delete with a reason (Puja 07-12-2026, src/lib/stores/entryDelete.ts).

const fld = 'h-8 rounded border border-slate-300 bg-white px-1 text-xs';
const COLS: { key: keyof EntryLogRow | 'act'; label: string }[] = [
  { key: 'at', label: 'When' }, { key: 'by', label: 'By' }, { key: 'order', label: 'Order' }, { key: 'section', label: 'Section' }, { key: 'lengthMm', label: 'Length mm' },
  { key: 'mark', label: 'Mark / part code' }, { key: 'stage', label: 'Stage' }, { key: 'pcs', label: 'Pcs' }, { key: 'kg', label: 'Kg' }, { key: 'cardNo', label: 'Card no.' },
  { key: 'mappedTo', label: 'Auto-mapped to' }, { key: 'remark', label: 'Sample / remark' }, { key: 'status', label: 'Status' }, { key: 'act', label: '' },
];
const STATUS_LABEL = { MAPPED: 'Mapped', TO_BE_MAPPED: 'To be mapped', VOIDED: 'Voided' } as const;

export function EntryLog({ rows, admin, canMap = false, deletable = false }: { rows: EntryLogRow[]; admin: boolean; canMap?: boolean; deletable?: boolean }) {
  const router = useRouter();
  const [f, setF] = useState<EntryLogFilter>(NO_LOG_FILTER);
  const [sort, setSort] = useState<{ key: keyof EntryLogRow; dir: 1 | -1 }>({ key: 'at', dir: -1 });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const del = useEntryDeleteStates('PROD_ENTRY', deletable ? rows.map((r) => r.entryId).filter((x): x is number => !!x) : []);
  const opts = (k: keyof EntryLogRow) => [...new Set(rows.map((r) => r[k]).filter((x): x is string => typeof x === 'string' && !!x))].sort();
  const shown = useMemo(() => {
    const out = filterLog(rows, f);
    const v = (r: EntryLogRow) => r[sort.key] ?? '';
    return [...out].sort((a, b) => {
      const x = v(a), y = v(b);
      return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true })) * sort.dir;
    });
  }, [rows, f, sort]);
  const pcs = shown.reduce((t, r) => t + r.pcs, 0);
  const kg = shown.reduce((t, r) => t + (r.kg ?? 0), 0);
  const set = (k: keyof EntryLogFilter) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const act = async (p: Promise<{ success: true; data: unknown } | { success: false; error: string }>, ok: string) => {
    const r = await p;
    setMsg(r.success ? { ok: true, text: typeof r.data === 'string' ? r.data : ok } : { ok: false, text: r.error });
    if (r.success) router.refresh();
  };
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center gap-1">
        <input type="date" value={f.from} onChange={set('from')} className={fld} title="From" />
        <input type="date" value={f.to} onChange={set('to')} className={fld} title="To" />
        <select value={f.order} onChange={set('order')} className={fld}><option value="">Order: all</option>{opts('order').map((x) => <option key={x} value={x}>{x}</option>)}</select>
        <select value={f.section} onChange={set('section')} className={fld}><option value="">Section: all</option>{opts('section').map((x) => <option key={x}>{x}</option>)}</select>
        <input value={f.mark} onChange={set('mark')} placeholder="Mark / part code" className={`${fld} w-28`} />
        <select value={f.stage} onChange={set('stage')} className={fld}><option value="">Stage: all</option>{opts('stage').map((x) => <option key={x}>{x}</option>)}</select>
        <select value={f.by} onChange={set('by')} className={fld}><option value="">Entered by: all</option>{opts('by').map((x) => <option key={x}>{x}</option>)}</select>
        <select value={f.status} onChange={set('status')} className={fld}><option value="">Status: all</option><option value="MAPPED">Mapped</option><option value="TO_BE_MAPPED">To be mapped</option><option value="VOIDED">Voided</option></select>
        <input value={f.q} onChange={set('q')} placeholder="Search" className={`${fld} w-32`} />
        <span className="text-xs text-slate-700"><b>{shown.length}</b> of {rows.length} entries · {pcs.toLocaleString('en-IN')} pcs · {Math.round(kg).toLocaleString('en-IN')} kg</span>
        {JSON.stringify(f) !== JSON.stringify(NO_LOG_FILTER) && <button className="text-xs text-blue-700 underline" onClick={() => setF(NO_LOG_FILTER)}>Clear</button>}
      </div>
      {msg && <p className={`text-xs ${msg.ok ? 'text-green-700' : 'text-rose-700'}`}>{msg.text}</p>}
      {deletable && <EntryDeleteBanner states={del.states} />}
      <div className="max-h-[60vh] overflow-auto rounded border">
        <table className="w-full text-xs">
          <thead className="sticky top-0 bg-slate-50 text-left text-slate-600">
            <tr>
              {COLS.map((c) => (
                <th key={c.key} className={`whitespace-nowrap p-1 ${c.key !== 'act' ? 'cursor-pointer select-none' : ''}`} onClick={() => c.key !== 'act' && setSort((s) => ({ key: c.key as keyof EntryLogRow, dir: s.key === c.key ? (s.dir === 1 ? -1 : 1) : c.key === 'at' ? -1 : 1 }))}>
                  {c.label}{sort.key === c.key ? (sort.dir === 1 ? ' ▲' : ' ▼') : ''}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => {
              const notMapped = r.status === 'TO_BE_MAPPED';
              const red = <span className="font-semibold text-rose-700">Not mapped</span>;
              return (
                <tr key={r.id} className={`border-t align-top ${notMapped ? 'bg-rose-50' : ''}`}>
                  <td className="whitespace-nowrap p-1">{new Date(r.at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}</td>
                  <td className="p-1">{r.by ?? '–'}</td>
                  <td className="p-1">{r.order ?? (notMapped ? red : '–')}{r.orderId ? <div><BomChip orderId={r.orderId} /></div> : null}</td>
                  <td className="p-1">{r.section ?? red}</td>
                  <td className="p-1">{r.lengthMm ?? '–'}</td>
                  <td className="p-1">{r.mark || r.partCode ? <>{r.partCode ? <b>{r.partCode} </b> : null}{r.mark}</> : red}</td>
                  <td className="p-1">{r.stage}</td>
                  <td className="p-1 text-right">{r.pcs}</td>
                  <td className="p-1 text-right">{r.kg !== null ? r.kg.toLocaleString('en-IN', { maximumFractionDigits: 1 }) : '–'}</td>
                  <td className="p-1">{r.cardNo ?? '–'}</td>
                  <td className="p-1">{r.mappedTo ?? (notMapped ? red : '–')}</td>
                  <td className="max-w-[16rem] p-1">
                    {r.remark ?? '–'}
                    {r.kanta ? <div className="text-[11px] font-semibold text-green-800">Kanta: {r.kanta}</div> : null}
                  </td>
                  <td className="p-1">{STATUS_LABEL[r.status]}</td>
                  <td className="whitespace-nowrap p-1">
                    {notMapped && canMap && r.entryId && (
                      <AddEntryDialog title={`Map entry #${r.entryId}`} label="Map now" className="rounded bg-blue-600 px-2 py-0.5 text-[11px] font-semibold text-white">
                        <form className="grid gap-2 text-sm" onSubmit={(e) => { e.preventDefault(); const v = String(new FormData(e.currentTarget).get('to') ?? ''); if (!v) return; void act(mapManualEntryAction({ entryId: r.entryId, ...(v.startsWith('C') ? { cardLineId: Number(v.slice(1)) } : { bomLineId: Number(v.slice(1)) }) }), 'Mapped.'); }}>
                          <p className="text-xs text-slate-600">{r.stage} · {r.pcs} pcs · typed {r.mark ?? '–'} {r.lengthMm ?? ''} mm · by {r.by ?? '–'}</p>
                          <select name="to" required defaultValue="" className="h-9 rounded border px-2"><option value="" disabled>Order → part / mark</option>{(r.candidates ?? []).map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}</select>
                          {!r.candidates?.length && <p className="text-xs text-rose-700">No matching card line or BOM mark – open the mapping screen.</p>}
                          <button className="h-9 rounded bg-blue-600 px-3 font-semibold text-white">Map (logged)</button>
                        </form>
                      </AddEntryDialog>
                    )}
                    {/* Puja 07-12-2026: Request delete (maker / head / Admin) → Admin approves; Admin's direct delete is a soft delete with a reason. */}
                    {deletable && r.entryId && (
                      <EntryDeleteCell kind="PROD_ENTRY" id={r.entryId} st={del.states?.rows[r.entryId]} ready={del.states?.ready ?? true} label={`${r.stage} · ${r.pcs} pcs · card ${r.cardNo ?? '–'}`} refresh={() => (del.reload(), router.refresh())} />
                    )}
                  </td>
                </tr>
              );
            })}
            {!shown.length && <tr><td colSpan={COLS.length} className="p-2 text-slate-500">No entry matches.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
