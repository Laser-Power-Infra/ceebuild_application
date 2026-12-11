'use client';

import { useEffect, useMemo, useState } from 'react';
import { indentRegisterAction } from '@/app/actions/rm';
import { REGISTER_EXCEL_HEAD, REGISTER_STATUSES, registerExcelRow, registerTotals, statusCounts, type RegisterRow, type RegisterStatus } from '@/lib/rm/indentRegister';
import { Badge, type Tone } from './parts';

const TONE: Record<RegisterStatus, Tone> = { 'To buy': 'red', Ordered: 'blue', Received: 'green', 'Met from stock': 'slate', 'Part from stock': 'amber', 'Already cut': 'green', Hold: 'amber' };
const th = 'whitespace-nowrap px-2 py-1.5 text-left text-xs font-semibold uppercase tracking-wide text-slate-500';
const td = 'px-2 py-1.5 text-sm text-slate-800 align-top';
const fmt = (n: number | null | undefined, d = 0) => (n == null ? '–' : n.toLocaleString('en-IN', { maximumFractionDigits: d, minimumFractionDigits: d }));
const mt = (kg: number) => fmt(kg / 1000, 3);
const dmy = (s: string | null) => (s ? s.slice(0, 10).split('-').reverse().join('-') : '–');
type Tab = 'All' | RegisterStatus;
const TABS: Tab[] = ['All', ...REGISTER_STATUSES];

/**
 * RM indent register (Puja 11-12-2026): every line of every order's current indent (+ supplementary), drafts, lines met
 * fully / partly from stock, pieces already cut for the order and hold lines included. Tabs switch one table (All · To
 * buy · Ordered · Received · Met from stock · Part from stock · Already cut · Hold). `orderId` = one order (Order › RM indent): the order column is left out.
 */
export function IndentRegisterTable({ orderId, title, text, reloadKey }: { orderId?: number; title?: string; text?: string; reloadKey?: number }) {
  const [rows, setRows] = useState<RegisterRow[] | null>(null);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const [tab, setTab] = useState<Tab>('All');
  useEffect(() => {
    let live = true;
    void indentRegisterAction(orderId ?? null).then((r) => {
      if (!live) return;
      if (r.success) setRows(r.data);
      else setError(r.error ?? 'Could not load');
    });
    return () => {
      live = false;
    };
  }, [orderId, reloadKey]);
  const searched = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return rows ?? [];
    return (rows ?? []).filter((r) =>
      [r.poNumber, r.indentNo, r.sectionLabel, r.orderedTo, r.poRef, r.holdReason, ...r.marks, ...r.lots.map((l) => l.lot), ...r.lots.map((l) => l.assignedBy)].some((v) => v?.toLowerCase().includes(s)),
    );
  }, [rows, q]);
  const counts = useMemo(() => statusCounts(searched), [searched]);
  const shown = useMemo(() => (tab === 'All' ? searched : searched.filter((r) => r.status === tab)), [searched, tab]);
  const tot = registerTotals(shown);

  async function exportExcel() {
    const XLSX = await import('xlsx');
    const ws = XLSX.utils.aoa_to_sheet([[...REGISTER_EXCEL_HEAD], ...shown.map(registerExcelRow)]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'RM indent');
    const day = new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);
    const who = orderId ? `-${(rows?.[0]?.poNumber ?? String(orderId)).replace(/[^A-Za-z0-9-]+/g, '_')}` : '';
    XLSX.writeFile(wb, `rm-indent${who}-${tab === 'All' ? 'all' : tab.toLowerCase().replace(/\s+/g, '-')}-${day}.xlsx`);
  }

  return (
    <div className="flex flex-col gap-3">
      {(title || text) && (
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            {title && <h1 className="text-xl font-semibold text-slate-900">{title}</h1>}
            {text && <p className="text-xs text-slate-500">{text}</p>}
          </div>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <div role="tablist" aria-label="Indent line status" className="flex flex-wrap gap-1">
          {TABS.map((t) => (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={tab === t}
              onClick={() => setTab(t)}
              className={`rounded-full border px-3 py-1 text-xs ${tab === t ? 'border-slate-800 bg-slate-800 text-white' : 'border-slate-300 bg-white text-slate-700'}`}
            >
              {t} · {counts[t]}
            </button>
          ))}
        </div>
        <input className="w-60 rounded border border-slate-300 px-2 py-1" placeholder="Search order, section, mark, vendor, lot" value={q} onChange={(e) => setQ(e.target.value)} />
        <button type="button" onClick={exportExcel} disabled={!shown.length} className="ml-auto rounded border border-emerald-600 bg-emerald-50 px-3 py-1.5 text-sm font-medium text-emerald-800 hover:bg-emerald-100 disabled:opacity-50">
          Export to Excel
        </button>
      </div>
      <p className="text-xs text-slate-500">
        {shown.length} lines · required <strong>{mt(tot.requiredKg)} MT</strong> = from stock <strong>{mt(tot.fromStockKg)} MT</strong> + already cut <strong>{mt(tot.alreadyCutKg)} MT</strong> + to buy <strong>{mt(tot.toBuyKg)} MT</strong>
      </p>
      {error ? (
        <p className="text-sm text-rose-700">{error}</p>
      ) : !rows ? (
        <p className="text-sm text-slate-500">Loading…</p>
      ) : !shown.length ? (
        <p className="text-sm text-slate-500">{rows.length ? 'No line in this view.' : 'No current indent.'}</p>
      ) : (
        <div className="overflow-x-auto rounded border border-slate-200 bg-white">
          <table className="min-w-full">
            <thead className="bg-slate-50">
              <tr>
                {!orderId && <th className={th}>Order (PO)</th>}
                <th className={th}>Indent</th>
                <th className={th}>Section</th>
                <th className={`${th} text-right`}>Length (mm)</th>
                <th className={th}>Marks</th>
                <th className={`${th} text-right`}>Required</th>
                <th className={`${th} text-right`}>From stock</th>
                <th className={`${th} text-right`}>Already cut</th>
                <th className={`${th} text-right`}>To buy</th>
                <th className={th}>Status</th>
                <th className={th}>Ordered to</th>
                <th className={th}>Stock lots used</th>
                <th className={th}>Hold reason</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.key} className={`border-t border-slate-100 ${r.status === 'Hold' ? 'bg-amber-50/50' : r.indentStatus === 'DRAFT' ? 'bg-slate-50/60' : ''}`}>
                  {!orderId && (
                    <td className={td}>
                      <a href={`/orders/${r.orderId}?tab=indent`} className="text-blue-700 hover:underline">
                        {r.poNumber}
                      </a>
                    </td>
                  )}
                  <td className={td}>
                    <div className="whitespace-nowrap font-medium">{r.indentNo}</div>
                    <div className={`text-[11px] ${r.indentStatus === 'DRAFT' ? 'font-semibold text-amber-700' : 'text-slate-500'}`}>
                      {r.indentStatusLabel}
                      {r.indentKind === 'SUPPLEMENTARY' ? ' · supplementary' : ''}
                    </div>
                  </td>
                  <td className={td}>
                    <div className="whitespace-nowrap">{r.sectionLabel}</div>
                    <div className="text-[11px] text-slate-500">{r.lengthType}</div>
                  </td>
                  <td className={`${td} text-right tabular-nums`}>{fmt(r.lengthMm)}</td>
                  <td className={td}>
                    <Marks marks={r.marks} />
                  </td>
                  <td className={`${td} text-right tabular-nums`}>
                    <div className="whitespace-nowrap">
                      {fmt(r.qty)} {r.qtyUnit}
                    </div>
                    <div className="text-[11px] text-slate-500">{mt(r.requiredKg)} MT</div>
                  </td>
                  <td className={`${td} text-right tabular-nums`}>
                    {r.fromStockKg > 0 ? (
                      <>
                        <div className="whitespace-nowrap">
                          {fmt(r.qtyFromStock)} {r.qtyUnit}
                        </div>
                        <div className="text-[11px] text-slate-500">{mt(r.fromStockKg)} MT</div>
                      </>
                    ) : (
                      '–'
                    )}
                  </td>
                  <td className={`${td} text-right tabular-nums`}>
                    {r.alreadyCutKg > 0 ? (
                      <>
                        <div className="whitespace-nowrap">{fmt(r.qtyAlreadyCut)} pcs</div>
                        <div className="text-[11px] text-slate-500">{mt(r.alreadyCutKg)} MT</div>
                      </>
                    ) : (
                      '–'
                    )}
                  </td>
                  <td className={`${td} text-right tabular-nums`}>
                    {r.toBuyKg > 0 ? (
                      <>
                        <div className="whitespace-nowrap">
                          {fmt(r.qtyToBuy)} {r.qtyUnit}
                        </div>
                        <div className="text-[11px] text-slate-500">{mt(r.toBuyKg)} MT</div>
                      </>
                    ) : (
                      '–'
                    )}
                  </td>
                  <td className={td}>
                    <Badge tone={TONE[r.status]}>{r.status}</Badge>
                    {r.status === 'Hold' && <div className="text-[11px] text-slate-500">{r.supplyStatus}</div>}
                    {r.receivedKg > 0 && r.supplyStatus !== 'Received' && <div className="text-[11px] text-slate-500">received {mt(r.receivedKg)} MT</div>}
                  </td>
                  <td className={`${td} text-xs`}>
                    {r.orderedTo || '–'}
                    {r.poRef && <div className="text-[11px] text-slate-500">PO {r.poRef}</div>}
                    {r.deliveryDate && <div className="text-[11px] text-slate-500">due {dmy(r.deliveryDate)}</div>}
                  </td>
                  <td className={`${td} text-xs`}>
                    {r.lots.length === 0
                      ? '–'
                      : r.lots.map((l, i) => (
                          <div key={i} className={i ? 'mt-1 border-t border-slate-100 pt-1' : ''}>
                            <div className="font-medium">{l.lot}</div>
                            <div className="text-[11px] text-slate-600">
                              {fmt(l.lengthMm)} mm · {l.bars > 0 ? `${fmt(l.bars)} bars${l.pcs ? ` / ${fmt(l.pcs)} pcs` : ''}` : `${fmt(l.pcs)} pcs`}
                              {l.markNo ? ` · ${l.markNo}` : ''}
                            </div>
                            <div className="text-[11px] text-slate-500">
                              {dmy(l.assignedAt)} · {l.assignedBy ?? '–'}
                              {l.basis ? ` · ${l.basis}` : ''}
                            </div>
                          </div>
                        ))}
                  </td>
                  <td className={`${td} text-xs text-slate-600`}>{r.holdReason ?? '–'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/** Marks of a line: the first three, the rest behind a show-all toggle. */
function Marks({ marks }: { marks: string[] }) {
  const [all, setAll] = useState(false);
  if (!marks.length) return <span className="text-slate-400">–</span>;
  const shown = all ? marks : marks.slice(0, 3);
  return (
    <span className="text-xs">
      {shown.join(', ')}
      {marks.length > 3 && (
        <button type="button" onClick={() => setAll((v) => !v)} className="ml-1 text-blue-700 hover:underline">
          {all ? 'show less' : `+${marks.length - 3} more`}
        </button>
      )}
    </span>
  );
}
