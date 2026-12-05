'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { acceptQueueLinesAction, correctPartLineAction, runIndentAutoApproveAction } from '@/app/actions/drawingmap';
import { AddEntryDialog } from '@/components/hub/AddEntryDialog';
import type { ApprovalLine } from '@/modules/drawingmap/server/validation';

// One approval queue (user 05-12-2026, R97): tiles on top, one table of every pending indent line; sections with free
// stock first; Accept (tick many) or Correction with remark right here – no separate page. Lines with a blocking
// drawing flag cannot be accepted until the flag is cleared.

const fld = 'h-8 rounded border border-slate-300 bg-white px-1 text-xs';
type F = { order: string; section: string; stock: string; state: string; q: string };
const NONE: F = { order: '', section: '', stock: '', state: '', q: '' };

export function ApprovalQueue({ lines, canApprove }: { lines: ApprovalLine[]; canApprove: boolean }) {
  const router = useRouter();
  const [f, setF] = useState<F>(NONE);
  const [pick, setPick] = useState<Set<number>>(new Set());
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const shown = useMemo(() => {
    const q = f.q.trim().toUpperCase();
    return lines.filter(
      (l) =>
        (!f.order || l.poNumber === f.order) &&
        (!f.section || l.section === f.section) &&
        (!f.stock || (f.stock === 'YES' ? l.stockBars > 0 : l.stockBars === 0)) &&
        (!f.state || (f.state === 'FLAG' ? l.blocking : f.state === 'RECHECK' ? l.state === 'RECHECK' : !l.blocking && l.state === 'PENDING')) &&
        (!q || `${l.poNumber} ${l.markNo} ${l.partCode ?? ''} ${l.item} ${l.section}`.toUpperCase().includes(q)),
    );
  }, [lines, f]);
  const tiles = [
    { k: '', label: 'Lines to approve', n: lines.length, color: '#1d4ed8' },
    { k: 'YES', label: 'Section in stock – approve first', n: lines.filter((l) => l.stockBars > 0).length, color: '#15803d' },
    { k: 'FLAG', label: 'Drawing flag – fix first', n: lines.filter((l) => l.blocking).length, color: '#b91c1c' },
    { k: 'RECHECK', label: 'Re-check (line / drawing changed)', n: lines.filter((l) => l.state === 'RECHECK').length, color: '#b45309' },
  ];
  const opts = (k: 'poNumber' | 'section') => [...new Set(lines.map((l) => l[k]))].sort();
  const acceptable = shown.filter((l) => !l.blocking);
  const accept = async (ids: number[]) => {
    const by: Record<number, number[]> = {};
    for (const l of lines.filter((x) => ids.includes(x.pieceId))) (by[l.orderId] ??= []).push(l.pieceId);
    setBusy(true);
    setMsg({ ok: true, text: `Saving ${ids.length} line(s)…` });
    // Never left greyed out on a failed / timed-out call ("bulk accept hangs", 05-12-2026).
    let r: Awaited<ReturnType<typeof acceptQueueLinesAction>>;
    try {
      r = await acceptQueueLinesAction(by);
    } catch (e) {
      r = { success: false, error: `Not saved – ${e instanceof Error ? e.message : 'the server did not answer'}. Reload and try again.` } as typeof r;
    } finally {
      setBusy(false);
    }
    setMsg(r.success ? { ok: true, text: r.data } : { ok: false, text: r.error });
    if (r.success) (setPick(new Set()), router.refresh());
  };
  return (
    <div className="grid gap-2">
      <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(170px,1fr))', gap: 8 }}>
        {tiles.map((t) => (
          <button key={t.label} className="rounded-xl p-3 text-left text-white" style={{ background: t.color }} onClick={() => setF({ ...NONE, ...(t.k === 'YES' ? { stock: 'YES' } : t.k ? { state: t.k } : {}) })}>
            <div className="text-sm font-bold">{t.label}</div>
            <div className="text-2xl font-extrabold">{t.n}</div>
          </button>
        ))}
        <a href="/factory/drawing-validation" className="rounded-xl bg-slate-700 p-3 text-white" style={{ textDecoration: 'none' }}>
          <div className="text-sm font-bold">Production drawings to validate</div>
          <div className="text-xs opacity-90">open the production drawing list →</div>
        </a>
      </div>
      <div className="flex flex-wrap items-center gap-1">
        <select value={f.order} onChange={(e) => setF({ ...f, order: e.target.value })} className={fld}><option value="">Order: all</option>{opts('poNumber').map((x) => <option key={x}>{x}</option>)}</select>
        <select value={f.section} onChange={(e) => setF({ ...f, section: e.target.value })} className={fld}><option value="">Section: all</option>{opts('section').map((x) => <option key={x}>{x}</option>)}</select>
        <select value={f.stock} onChange={(e) => setF({ ...f, stock: e.target.value })} className={fld}><option value="">Stock: any</option><option value="YES">In stock</option><option value="NO">Not in stock</option></select>
        <select value={f.state} onChange={(e) => setF({ ...f, state: e.target.value })} className={fld}><option value="">Status: any</option><option value="OK">Ready to accept</option><option value="FLAG">Drawing flag</option><option value="RECHECK">Re-check</option></select>
        <input value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} placeholder="Search order / mark / item" className={`${fld} w-44`} />
        <span className="text-xs text-slate-700"><b>{shown.length}</b> of {lines.length} lines</span>
        {canApprove && (
          <>
            <button className="h-8 rounded bg-slate-100 px-2 text-xs font-semibold" onClick={() => setPick(new Set(acceptable.map((l) => l.pieceId)))}>Tick all shown ({acceptable.length})</button>
            <button className="h-8 rounded bg-green-600 px-3 text-xs font-semibold text-white disabled:opacity-50" disabled={busy || !pick.size} onClick={() => void accept([...pick])}>Accept ticked ({pick.size})</button>
            <button
              className="h-8 rounded border border-green-600 px-2 text-xs font-semibold text-green-700 disabled:opacity-50"
              disabled={busy}
              title="Accept every line that passes the rules: drawing match, weight within ± tolerance of standard, mark unique, PO on file"
              onClick={async () => {
                setBusy(true);
                try {
                  const r = await runIndentAutoApproveAction();
                  setMsg(r.success ? { ok: true, text: r.data } : { ok: false, text: r.error });
                  if (r.success) router.refresh();
                } catch {
                  setMsg({ ok: false, text: 'Not run – the server did not answer. Reload and try again.' });
                } finally {
                  setBusy(false);
                }
              }}
            >
              Run auto-approve
            </button>
          </>
        )}
      </div>
      {msg && <p className={`text-xs ${msg.ok ? 'text-green-700' : 'text-rose-700'}`}>{msg.text}</p>}
      <div className="max-h-[65vh] overflow-auto rounded border">
        <table className="w-full text-xs">
          <thead className="sticky top-0 bg-slate-50 text-left text-slate-600">
            <tr>{['', 'Order', 'Mark / part', 'Item', 'Section', 'Length mm', 'Qty', 'Kg', 'Free stock bars', 'Drawing', 'Why not auto', ''].map((h, n) => <th key={n} className="p-1">{h}</th>)}</tr>
          </thead>
          <tbody>
            {shown.map((l) => (
              <tr key={l.pieceId} className={`border-t align-top ${l.blocking ? 'bg-rose-50' : l.stockBars > 0 ? 'bg-green-50' : ''}`}>
                <td className="p-1">{canApprove && !l.blocking && <input type="checkbox" checked={pick.has(l.pieceId)} onChange={(e) => { const n = new Set(pick); if (e.target.checked) n.add(l.pieceId); else n.delete(l.pieceId); setPick(n); }} />}</td>
                <td className="p-1"><b>{l.poNumber}</b><div className="text-slate-500">{l.indentNo}{l.deliveryDue ? ` · due ${l.deliveryDue.split('-').reverse().join('-')}` : ''}</div></td>
                <td className="p-1">{l.partCode ? <b>{l.partCode} </b> : null}{l.markNo}{l.state === 'RECHECK' && <div className="text-amber-700">re-check</div>}</td>
                <td className="max-w-[12rem] p-1">{l.item}</td>
                <td className="p-1">{l.section}</td>
                <td className="p-1">{l.lengthMm ?? '–'}</td>
                <td className="p-1">{l.totalQty ?? '–'}</td>
                <td className="p-1">{l.totalWtKg !== null ? Math.round(l.totalWtKg) : '–'}</td>
                <td className="p-1">{l.stockBars > 0 ? <b className="text-green-700">{l.stockBars}</b> : '–'}</td>
                <td className="max-w-[16rem] p-1">{l.approvedNo ?? '–'}{l.flags.length > 0 && <div className={l.blocking ? 'font-semibold text-rose-700' : 'text-amber-700'}>{l.flags.join(' · ')}</div>}</td>
                <td className="max-w-[14rem] p-1 text-slate-600">{l.autoReasons.length ? l.autoReasons.join(' · ') : <span className="text-green-700">passes – auto-approved on the next run</span>}</td>
                <td className="whitespace-nowrap p-1">
                  {canApprove && !l.blocking && <button className="mr-1 rounded bg-green-600 px-2 py-0.5 font-semibold text-white" disabled={busy} onClick={() => void accept([l.pieceId])}>Accept</button>}
                  {canApprove && (
                    <AddEntryDialog title={`Correction – ${l.poNumber} ${l.markNo}`} label="Correction" className="rounded border border-amber-400 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                      <form className="grid gap-2 text-sm" onSubmit={async (e) => { e.preventDefault(); const d = new FormData(e.currentTarget); const r = await correctPartLineAction(l.orderId, l.pieceId, { lengthMm: d.get('lengthMm'), totalQty: d.get('totalQty'), remark: d.get('remark') }); setMsg(r.success ? { ok: true, text: `${l.markNo} corrected.` } : { ok: false, text: r.error }); if (r.success) router.refresh(); }}>
                        <p className="text-xs text-slate-600">{l.item} · {l.section} · now {l.lengthMm ?? '–'} mm × {l.totalQty ?? '–'}</p>
                        <label>Length mm<input name="lengthMm" type="number" defaultValue={l.lengthMm ?? ''} className="h-9 w-full rounded border px-2" /></label>
                        <label>Total qty<input name="totalQty" type="number" defaultValue={l.totalQty ?? ''} className="h-9 w-full rounded border px-2" /></label>
                        <label>Remark (what is wrong, what it should be)<input name="remark" required className="h-9 w-full rounded border px-2" /></label>
                        <button className="h-9 rounded bg-amber-600 px-3 font-semibold text-white">Save correction (logged)</button>
                      </form>
                    </AddEntryDialog>
                  )}
                </td>
              </tr>
            ))}
            {!shown.length && <tr><td colSpan={12} className="p-2 text-slate-500">Nothing to approve.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
