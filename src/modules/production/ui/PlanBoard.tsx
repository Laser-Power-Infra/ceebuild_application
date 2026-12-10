'use client';

import { Fragment, useMemo, useState } from 'react';
import { setProposedVendorAction } from '@/app/actions/dailyPlan';
import type { DraftBomInfo } from '../dailyPlanTypes';
import { BomIssueTable, ValidateBom } from './ReceiptPlan';
import { ProvisionalTag } from '@/modules/orders/ui/ProvisionalTag';
import {
  SECTION_TYPES, SM_NO_FILTERS, SM_STATUS_LABEL, scrapTone, smFilter, smTotals, vendorOf,
  type PlanTab, type SectionType, type SmFilters, type SmRow,
} from '@/lib/planning/stockMissing';

// Daily Plan board (user 04-12-2026): ONE filter bar for the page and ONE table with 4 tabs – Plan now / Ordered –
// awaiting / Missing – raise indent / BOM not validated. Default sort: order due date, then open kg (largest);
// clicking a header re-sorts (third click = default again).

export type BoardTab = PlanTab | 'BOM';
export type DraftBomRow = DraftBomInfo;
export type BoardFilters = Omit<SmFilters, 'statuses'>;
export const NO_FILTERS: BoardFilters = { orders: [], client: '', types: [], vendors: [], q: '' };

const kg = (v: number | null | undefined) => (v === null || v === undefined ? '–' : Math.round(v).toLocaleString('en-IN'));
const dmy = (s: string | null) => (s ? s.split('-').reverse().join('-') : '–');
const TAB_LABEL: Record<BoardTab, string> = { PLAN: 'Plan now', AWAITING: 'Ordered – awaiting', MISSING: 'Missing – raise indent', BOM: 'BOM not validated' };
const TAB_CLS: Record<BoardTab, string> = { PLAN: 'border-emerald-600 text-emerald-800', AWAITING: 'border-blue-600 text-blue-800', MISSING: 'border-rose-600 text-rose-800', BOM: 'border-slate-500 text-slate-700' };

/** Rows after the page filter bar (draft-BOM rows: order, client and search only). */
export function filterRows(rows: SmRow[], f: BoardFilters): SmRow[] {
  return smFilter(rows, { ...SM_NO_FILTERS, ...f });
}
export function filterDrafts(rows: DraftBomRow[], f: BoardFilters): DraftBomRow[] {
  const q = f.q.trim().toUpperCase().replace(/\s+/g, '');
  if (f.types.length || f.vendors.length) return [];
  return rows.filter((r) => (!f.orders.length || f.orders.includes(r.orderId)) && (!f.client || r.client === f.client) && (!q || r.poNumber.toUpperCase().replace(/\s+/g, '').includes(q)));
}
const byDue = (a: { deliveryDue: string | null }, b: { deliveryDue: string | null }) => (a.deliveryDue ?? '9999').localeCompare(b.deliveryDue ?? '9999');
export const boardDefaultSort = (a: SmRow, b: SmRow) => byDue(a, b) || (b.openKg ?? 0) - (a.openKg ?? 0) || a.section.localeCompare(b.section);

function Multi<T extends string | number>({ label, options, value, onChange }: { label: string; options: { v: T; l: string }[]; value: T[]; onChange: (v: T[]) => void }) {
  return (
    <details className="relative">
      <summary className="h-9 cursor-pointer list-none rounded border border-slate-300 bg-white px-2 py-2 text-xs">{label}{value.length ? ` (${value.length})` : ': all'} ▾</summary>
      <div className="absolute z-20 mt-1 max-h-64 w-64 overflow-auto rounded border bg-white p-2 shadow-lg">
        {options.map((o) => (
          <label key={String(o.v)} className="flex items-center gap-2 py-0.5 text-xs">
            <input type="checkbox" checked={value.includes(o.v)} onChange={(e) => onChange(e.target.checked ? [...value, o.v] : value.filter((x) => x !== o.v))} />
            {o.l}
          </label>
        ))}
        {!options.length && <span className="text-xs text-slate-500">Nothing to pick</span>}
      </div>
    </details>
  );
}

/** The page's one filter bar. */
export function PlanFilterBar({ rows, drafts, f, setF, shown, total }: { rows: SmRow[]; drafts: DraftBomRow[]; f: BoardFilters; setF: (f: BoardFilters) => void; shown: number; total: number }) {
  const orders = useMemo(() => [...new Map([...rows, ...drafts].map((r) => [r.orderId, r.poNumber])).entries()].sort((a, b) => a[1].localeCompare(b[1])), [rows, drafts]);
  const clients = useMemo(() => [...new Set([...rows, ...drafts].map((r) => r.client).filter((c): c is string => !!c))].sort(), [rows, drafts]);
  const vendors = useMemo(() => [...new Set(rows.filter((r) => r.tab !== 'PLAN').map(vendorOf))].sort(), [rows]);
  const filtered = JSON.stringify(f) !== JSON.stringify(NO_FILTERS);
  return (
    <div className="flex flex-wrap items-center gap-2 rounded border bg-white p-2">
      <Multi label="Order" options={orders.map(([v, l]) => ({ v, l }))} value={f.orders} onChange={(orders) => setF({ ...f, orders })} />
      <select className="h-9 rounded border border-slate-300 bg-white px-1 text-xs" value={f.client} onChange={(e) => setF({ ...f, client: e.target.value })}>
        <option value="">Client: all</option>
        {clients.map((c) => <option key={c} value={c}>{c}</option>)}
      </select>
      <Multi<SectionType> label="Section type" options={SECTION_TYPES.map((t) => ({ v: t, l: t }))} value={f.types} onChange={(types) => setF({ ...f, types })} />
      <Multi label="Ordered to / proposed" options={vendors.map((v) => ({ v, l: v }))} value={f.vendors} onChange={(vendors) => setF({ ...f, vendors })} />
      <input className="h-9 w-52 rounded border border-slate-300 bg-white px-2 text-xs" placeholder="Search section or order no." value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} />
      <span className="text-xs text-slate-700"><b>{shown}</b> of {total} rows</span>
      {filtered && <button className="text-xs text-blue-700 underline" onClick={() => setF(NO_FILTERS)}>Clear filters</button>}
    </div>
  );
}

type Col = { key: string; label: string; sort?: (a: SmRow, b: SmRow) => number; cell: (r: SmRow) => React.ReactNode };

/** The one table with 4 tabs. */
export function PlanTabs({ rows, drafts, tab, setTab, admin, vendorChoices, onAdd, onVendorChanged, onBomValidated }: {
  rows: SmRow[];
  drafts: DraftBomRow[];
  tab: BoardTab;
  setTab: (t: BoardTab) => void;
  admin: boolean;
  vendorChoices: string[];
  onAdd: (r: SmRow) => void;
  onVendorChanged: (msg: string, ok: boolean) => void;
  /** After "Validate BOM" on the BOM not validated tab (refresh). */
  onBomValidated?: (msg: string, ok: boolean) => void;
}) {
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 } | null>(null);
  const [openBom, setOpenBom] = useState<Record<number, boolean>>({});
  const [ovr, setOvr] = useState<Record<string, string>>({});
  const of = (t: PlanTab) => rows.filter((r) => r.tab === t);
  const counts: Record<BoardTab, { n: number; kg: number }> = {
    PLAN: { n: of('PLAN').length, kg: of('PLAN').reduce((t, r) => t + (r.openKg ?? 0), 0) },
    AWAITING: { n: of('AWAITING').length, kg: of('AWAITING').reduce((t, r) => t + (r.openKg ?? 0), 0) },
    MISSING: { n: of('MISSING').length, kg: of('MISSING').reduce((t, r) => t + (r.openKg ?? 0), 0) },
    BOM: { n: drafts.length, kg: drafts.reduce((t, r) => t + (r.kg ?? 0), 0) },
  };
  const proposedOf = (r: SmRow) => (ovr[r.key] !== undefined ? (ovr[r.key] ? { vendor: ovr[r.key], basis: 'set by Admin', override: true } : r.proposed && { ...r.proposed, override: false }) : r.proposed);
  const changeVendor = async (r: SmRow, v: string) => {
    const res = await setProposedVendorAction(r.orderId, r.sectionKey, v);
    if (!res.success) return onVendorChanged(res.error, false);
    setOvr((o) => ({ ...o, [r.key]: v }));
    onVendorChanged(res.data, true);
  };

  const base: Col[] = [
    { key: 'section', label: 'Section', sort: (a, b) => a.section.localeCompare(b.section), cell: (r) => <><b>{r.section}</b><div className="text-slate-500">{r.type}</div></> },
    { key: 'order', label: 'Order', sort: (a, b) => a.poNumber.localeCompare(b.poNumber), cell: (r) => <><a className="text-blue-700 underline" href={`/orders/${r.orderId}`}>{r.poNumber}</a><ProvisionalTag po={r.poNumber} />{r.client && <div className="max-w-[12rem] truncate text-slate-500">{r.client}</div>}</> },
    { key: 'due', label: 'Due', sort: byDue, cell: (r) => dmy(r.deliveryDue) },
    { key: 'pcs', label: 'Open pcs', sort: (a, b) => a.openPieces - b.openPieces, cell: (r) => r.openPieces },
    { key: 'kg', label: 'Open kg', sort: (a, b) => (a.openKg ?? 0) - (b.openKg ?? 0), cell: (r) => kg(r.openKg) },
  ];
  const indentCol: Col = { key: 'indent', label: 'Indent no. / date', sort: (a, b) => (a.indentNo ?? '~').localeCompare(b.indentNo ?? '~'), cell: (r) => (r.indentNo ? <>{r.indentNo}<div className="text-slate-500">{dmy(r.indentDate)}</div></> : '–') };
  const cols: Record<PlanTab, Col[]> = {
    PLAN: [
      ...base,
      { key: 'bars', label: 'Bars to plan from (what they give)', cell: (r) => <>{r.nest?.text ?? '–'}{r.part === 'COVERED' && <div className="text-amber-700">covered part – balance in {r.status === 'NOT_INDENTED' ? 'Missing' : 'Ordered – awaiting'}</div>}</> },
      { key: 'scrap', label: 'Scrap %', sort: (a, b) => (a.nest?.scrapPct ?? 999) - (b.nest?.scrapPct ?? 999), cell: (r) => { const p = r.nest?.scrapPct ?? null; const t = scrapTone(p); return <span className={`rounded px-1.5 py-0.5 font-semibold ${t === 'green' ? 'bg-green-100 text-green-800' : t === 'amber' ? 'bg-amber-100 text-amber-800' : t === 'red' ? 'bg-rose-100 text-rose-800' : 'text-slate-500'}`}>{p === null ? '–' : `${p}%`}</span>; } },
      { key: 'npcs', label: 'Pcs from these bars', sort: (a, b) => (a.nest?.pcs ?? 0) - (b.nest?.pcs ?? 0), cell: (r) => r.nest?.pcs ?? '–' },
      { key: 'rem', label: 'Remnant to offcut (mm)', cell: (r) => (r.nest ? r.nest.remnantMm : '–') },
      { key: 'act', label: 'Action', cell: (r) => (admin && r.nest?.pcs ? <button className="rounded bg-emerald-600 px-2 py-0.5 font-semibold text-white" onClick={() => onAdd(r)}>+ Add to today&apos;s plan</button> : '–') },
    ],
    AWAITING: [
      ...base,
      indentCol,
      { key: 'status', label: 'Status', sort: (a, b) => a.status.localeCompare(b.status), cell: (r) => <>{SM_STATUS_LABEL[r.status]}{r.receivedKg > 0 && <div className="text-slate-500">{kg(r.receivedKg)} kg received</div>}</> },
      { key: 'to', label: 'Ordered to', sort: (a, b) => vendorOf(a).localeCompare(vendorOf(b)), cell: (r) => (r.orderedTo ? <>{r.orderedTo.vendor ?? '–'}<div className="text-slate-500">PO {r.orderedTo.poNo}{r.orderedTo.poDate ? ` · ${dmy(r.orderedTo.poDate)}` : ''}</div></> : <span className="text-amber-700">PO not placed{r.proposed?.vendor ? ` – proposed ${r.proposed.vendor}` : ''}</span>) },
      { key: 'exp', label: 'Expected', sort: (a, b) => (a.expectedDate ?? '9999').localeCompare(b.expectedDate ?? '9999'), cell: (r) => dmy(r.expectedDate) },
      { key: 'act', label: 'Action', cell: (r) => <a className="text-blue-700 underline" href={`/orders/${r.orderId}?tab=indent`}>{r.orderedTo ? 'View PO' : 'Open indent'}</a> },
    ],
    MISSING: [
      ...base,
      { key: 'why', label: 'Why', cell: (r) => (r.reason === 'ALL_ON_PLANS' ? 'All bars already on open plans' : 'No bar in store / accepted lots') },
      { key: 'prop', label: 'Proposed vendor', sort: (a, b) => vendorOf(a).localeCompare(vendorOf(b)), cell: (r) => {
        const p = proposedOf(r);
        if (!p) return '–';
        return (
          <>
            {admin ? (
              <select className="max-w-[11rem] rounded border px-1" value={p.override ? (p.vendor ?? '') : ''} onChange={(e) => void changeVendor(r, e.target.value)} title={p.basis}>
                <option value="">{p.override ? '(back to rule)' : `${r.proposed?.vendor ?? '–'} (rule)`}</option>
                {vendorChoices.map((v) => <option key={v} value={v}>{v}</option>)}
              </select>
            ) : (p.vendor ?? '–')}
            <div className="text-slate-500">{p.basis}</div>
          </>
        );
      } },
      { key: 'act', label: 'Action', cell: (r) => <a className="rounded bg-rose-600 px-2 py-0.5 font-semibold text-white" href={`/orders/${r.orderId}?tab=indent`}>Raise indent</a> },
    ],
  };

  const list = tab === 'BOM' ? [] : of(tab);
  const sorter = tab !== 'BOM' && sort ? cols[tab].find((c) => c.key === sort.key)?.sort : undefined;
  const shown = sorter && sort ? [...list].sort((a, b) => sorter(a, b) * sort.dir || boardDefaultSort(a, b)) : [...list].sort(boardDefaultSort);
  const totals = smTotals(list);
  const drafted = [...drafts].sort((a, b) => byDue(a, b) || (b.kg ?? 0) - (a.kg ?? 0));

  return (
    <section className="rounded border bg-white p-3 text-sm">
      <div className="mb-2 flex flex-wrap gap-1 border-b">
        {(['PLAN', 'AWAITING', 'MISSING', 'BOM'] as BoardTab[]).map((t) => (
          <button key={t} className={`-mb-px border-b-2 px-3 py-1.5 text-xs font-semibold ${tab === t ? TAB_CLS[t] : 'border-transparent text-slate-500'}`} onClick={() => (setTab(t), setSort(null))}>
            {TAB_LABEL[t]} <span className="font-normal">({counts[t].n} · {kg(counts[t].kg)} kg)</span>
          </button>
        ))}
      </div>
      {(tab === 'AWAITING' || tab === 'MISSING') && (() => {
        // Reconciles with the old "Stock missing" count: every section with no bar = awaiting + missing.
        const noBar = rows.filter((r) => r.tab !== 'PLAN');
        const secs = new Set(noBar.map((r) => r.sectionKey)).size;
        const aw = new Set(noBar.filter((r) => r.tab === 'AWAITING').map((r) => r.sectionKey)).size;
        const mi = new Set(noBar.filter((r) => r.tab === 'MISSING').map((r) => r.sectionKey)).size;
        return <p className="mb-2 text-xs text-slate-700">No bar to plan from: <b>{secs}</b> section(s) = {aw} with an indent / PO (Ordered – awaiting) + {mi} without (Missing). A section can be in both when its orders differ.</p>;
      })()}
      {(tab === 'AWAITING' || tab === 'MISSING') && totals.byVendor.length > 0 && (
        <div className="mb-2 flex flex-wrap gap-2 text-xs">
          {totals.byVendor.map((v) => <span key={v.vendor} className="rounded border bg-slate-50 px-2 py-0.5">{v.vendor} <b>{kg(v.kg)} kg</b></span>)}
        </div>
      )}
      <div className="overflow-x-auto">
        {tab === 'BOM' ? (
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-left text-slate-600"><tr><th className="p-1">Order</th><th className="p-1">Client</th><th className="p-1">Due</th><th className="p-1">BOM kg</th><th className="p-1">Why not validated</th><th className="p-1">Action</th></tr></thead>
            <tbody>
              {drafted.map((d) => (
                <Fragment key={d.orderId}>
                  <tr className="border-t align-top">
                    <td className="p-1 font-semibold">{d.poNumber}</td>
                    <td className="p-1">{d.client ?? '–'}</td>
                    <td className="p-1">{dmy(d.deliveryDue)}</td>
                    <td className="p-1">{kg(d.kg)}</td>
                    <td className="p-1">
                      {d.flaggedRows ? <span className="font-semibold text-rose-700">Draft – {d.flaggedRows} row(s) with issues</span> : <span>Draft – no issue, ready to validate</span>}
                      {d.flaggedRows > 0 && <button className="ml-1 text-blue-700 underline" onClick={() => setOpenBom((x) => ({ ...x, [d.orderId]: !x[d.orderId] }))}>{openBom[d.orderId] ? 'hide rows' : 'show rows'}</button>}
                    </td>
                    <td className="p-1"><ValidateBom orderId={d.orderId} uploadId={d.uploadId} flaggedRows={d.flaggedRows} admin={admin} onDone={(ok, t) => onBomValidated?.(`${d.poNumber}: ${t}`, ok)} /></td>
                  </tr>
                  {openBom[d.orderId] && <tr><td colSpan={6} className="p-1"><BomIssueTable rows={d.issues} more={d.flaggedRows - d.issues.length} /></td></tr>}
                </Fragment>
              ))}
              {!drafted.length && <tr><td colSpan={6} className="p-2 text-slate-500">No order with a draft BOM.</td></tr>}
            </tbody>
          </table>
        ) : (
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-left text-slate-600">
              <tr>
                {cols[tab].map((c) => (
                  <th key={c.key} className={`whitespace-nowrap p-1 ${c.sort ? 'cursor-pointer select-none' : ''}`} onClick={() => c.sort && setSort((s) => (s?.key === c.key ? (s.dir === 1 ? { key: c.key, dir: -1 } : null) : { key: c.key, dir: 1 }))}>
                    {c.label}{sort?.key === c.key ? (sort.dir === 1 ? ' ▲' : ' ▼') : ''}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.key} className="border-t align-top">
                  {cols[tab].map((c) => <td key={c.key} className="p-1">{c.cell(r)}</td>)}
                </tr>
              ))}
              {!shown.length && <tr><td colSpan={cols[tab].length} className="p-2 text-slate-500">No row matches the filters.</td></tr>}
            </tbody>
          </table>
        )}
      </div>
    </section>
  );
}
