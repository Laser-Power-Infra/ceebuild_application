'use client';

import { useEffect, useMemo, useState } from 'react';
import { indentLineRowsAction } from '@/app/actions/rm';
import type { IndentLineRow, IndentLineStatus } from '@/modules/rm/server/indentLineStatus';
import { Badge, type Tone } from './parts';
import { indentRegisterHref } from '@/lib/rm/indentRegisterFilter';

const TONE: Record<IndentLineStatus, Tone> = { Pending: 'amber', Overdue: 'red', Hold: 'slate' };
const th = 'px-2 py-1.5 text-left text-xs font-semibold uppercase tracking-wide text-slate-500';
const td = 'px-2 py-1.5 text-sm text-slate-800 align-top';
const fmt = (n: number | null | undefined, d = 0) => (n == null ? '–' : n.toLocaleString('en-IN', { maximumFractionDigits: d, minimumFractionDigits: d }));
const dmy = (s: string | null) => (s ? s.split('-').reverse().join('-') : '–');

/**
 * RM indent lines as one table (Minmoy 11-12-2026): Item | Qty | Length | Order to | Order status (Pending / Overdue / Hold).
 * `notOrdered` = RM purchase plan: only lines not yet allotted to any vendor, with Export to Excel.
 */
export function IndentLineTable({ notOrdered = false, title, text }: { notOrdered?: boolean; title: string; text: string }) {
  const [rows, setRows] = useState<IndentLineRow[] | null>(null);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<'' | IndentLineStatus>('');
  useEffect(() => {
    indentLineRowsAction(notOrdered).then((r) => (r.success ? setRows(r.data) : setError(r.error ?? 'Could not load')));
  }, [notOrdered]);
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (rows ?? []).filter(
      (r) => (!status || r.status === status) && (!s || [r.item, r.markNo, r.indentNo, r.orderedTo, r.tallyPo].some((v) => v?.toLowerCase().includes(s))),
    );
  }, [rows, q, status]);
  const count = (st: IndentLineStatus) => (rows ?? []).filter((r) => r.status === st).length;
  const totalKg = shown.reduce((a, r) => a + (r.kg ?? 0), 0);

  async function exportExcel() {
    const XLSX = await import('xlsx');
    // Tracked by the indent no. only (Puja 11-12-2026, rule 240) – no client PO column.
    const head = ['Indent', 'Item', 'Mark', 'Qty', 'Unit', 'Kg', 'Length (mm)', 'Order to', 'Order status', 'Hold reason', 'Delivery date', 'Our PO'];
    const data = shown.map((r) => [r.indentNo ?? '', r.item, r.markNo ?? '', r.qty, r.qtyUnit, r.kg ?? '', r.lengthMm ?? '', r.orderedTo, r.status, r.holdReason ?? '', dmy(r.deliveryDate), r.tallyPo ?? '']);
    const ws = XLSX.utils.aoa_to_sheet([head, ...data]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, notOrdered ? 'RM to order' : 'RM indent');
    const day = new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);
    XLSX.writeFile(wb, `${notOrdered ? 'rm-purchase-plan' : 'rm-indent'}-${day}.xlsx`);
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">{title}</h1>
          <p className="text-xs text-slate-500">{text}</p>
        </div>
        <button type="button" onClick={exportExcel} disabled={!shown.length} className="rounded border border-emerald-600 bg-emerald-50 px-3 py-1.5 text-sm font-medium text-emerald-800 hover:bg-emerald-100 disabled:opacity-50">
          Export to Excel
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <input className="w-64 rounded border border-slate-300 px-2 py-1" placeholder="Search item, mark, indent, vendor" value={q} onChange={(e) => setQ(e.target.value)} />
        {(['', 'Pending', 'Overdue', 'Hold'] as const).map((s) => (
          <button
            key={s || 'all'}
            type="button"
            onClick={() => setStatus(s)}
            className={`rounded-full border px-3 py-1 text-xs ${status === s ? 'border-slate-800 bg-slate-800 text-white' : 'border-slate-300 bg-white text-slate-700'}`}
          >
            {s ? `${s} · ${count(s)}` : `All · ${rows?.length ?? 0}`}
          </button>
        ))}
        <span className="ml-auto text-xs text-slate-500">
          {shown.length} lines · {fmt(totalKg / 1000, 3)} MT
        </span>
      </div>
      {error ? (
        <p className="text-sm text-rose-700">{error}</p>
      ) : !rows ? (
        <p className="text-sm text-slate-500">Loading…</p>
      ) : !shown.length ? (
        <p className="text-sm text-slate-500">{notOrdered ? 'Every indent line is allotted to a vendor.' : 'No open indent lines.'}</p>
      ) : (
        <div className="overflow-x-auto rounded border border-slate-200 bg-white">
          <table className="min-w-full">
            <thead className="bg-slate-50">
              <tr>
                <th className={th}>Item</th>
                <th className={`${th} text-right`}>Qty</th>
                <th className={`${th} text-right`}>Length (mm)</th>
                <th className={th}>Order to</th>
                <th className={th}>Order status</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.id} className={`border-t border-slate-100 ${r.status === 'Overdue' ? 'bg-rose-50' : ''}`}>
                  <td className={td}>
                    <div className="font-medium">{r.item}</div>
                    <div className="text-[11px] text-slate-500">
                      {r.markNo ? `${r.markNo} · ` : ''}
                      {r.indentNo ? <a href={indentRegisterHref(r.indentNo)} className="text-blue-700 hover:underline">{r.indentNo}</a> : 'no indent'}
                    </div>
                  </td>
                  <td className={`${td} text-right`}>
                    {fmt(r.qty)} {r.qtyUnit.toLowerCase()}
                    {r.kg != null && <div className="text-[11px] text-slate-500">{fmt(r.kg)} kg</div>}
                  </td>
                  <td className={`${td} text-right`}>{fmt(r.lengthMm)}</td>
                  <td className={td}>
                    <span className={r.ordered ? '' : 'text-slate-500'}>{r.orderedTo}</span>
                    {r.tallyPo && <div className="text-[11px] text-slate-500">PO {r.tallyPo}</div>}
                  </td>
                  <td className={td}>
                    <Badge tone={TONE[r.status]}>{r.status}</Badge>
                    {r.holdReason ? (
                      <div className="text-[11px] text-slate-500">{r.holdReason}</div>
                    ) : r.deliveryDate ? (
                      <div className="text-[11px] text-slate-500">due {dmy(r.deliveryDate)}</div>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
