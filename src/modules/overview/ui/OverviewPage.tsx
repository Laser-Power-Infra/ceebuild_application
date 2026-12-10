'use client';

import { isAdminRole } from '@/lib/auth/session';
import { BomChip } from '@/components/BomChip';
import { can, isMoneyKey } from '@/lib/auth/permissions';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { ServerTable, Kpi, fmtNum } from '@/components/ServerTable';
import { Button } from '@/components/ui/button';
import { FormError } from '@/components/Modal';
import type { DataColumn } from '@/components/data-table/types';
import { opsActions } from '@/lib/opsSlice';
import { useAppDispatch, useAppSelector } from '@/lib/store';
import { initialTable } from '@/lib/opsSlice';
import { listFlagsAction, listOverviewAction, listOverviewFacetAction, masterFlagsAction, overviewStatsAction, stateSummaryAction } from '@/app/actions/overview';
import type { MasterFlag, OrderFlag, OverviewMeta, OverviewRow, OverviewStats, StateSummaryRow } from '../types';
import { FlagList } from './FlagList';
import { PoProfitPanel } from './PoProfitPanel';
import { CLOSED_STATUSES } from '@/modules/orders/columns';
import { drillHref } from '@/lib/ui/drill';
import { outstandingGap } from '@/lib/overview/outstandingGap';

const TABLE_ID = 'overview';
const HERE = '/overview';

const COLUMNS: DataColumn<OverviewRow>[] = [
  { key: 'poNumber', label: 'PO no', kind: 'text', sortable: true, sticky: true, width: 150 },
  { key: 'client', label: 'Client', kind: 'text', sortable: true, filter: true, width: 200 },
  { key: 'status', label: 'Stage', kind: 'text', sortable: true, filter: true, width: 140 },
  { key: 'flags', label: 'Flags', kind: 'number', sortable: true, align: 'right', width: 80 },
  { key: 'daysSincePo', label: 'Days since PO', kind: 'number', sortable: true, align: 'right', width: 110 },
  { key: 'deliveryDue', label: 'Delivery due', kind: 'date', sortable: true, width: 120 },
  { key: 'daysLate', label: 'Days late', kind: 'number', sortable: true, align: 'right', width: 90 },
  { key: 'orderedMt', label: 'Ordered MT', kind: 'number', sortable: true, align: 'right', width: 110 },
  { key: 'cutMt', label: 'Cut MT', kind: 'number', sortable: true, align: 'right', width: 90 },
  { key: 'galvanisedMt', label: 'Galv MT', kind: 'number', sortable: true, align: 'right', width: 90 },
  { key: 'inspectedMt', label: 'Inspected MT', kind: 'number', sortable: true, align: 'right', width: 110 },
  { key: 'dispatchedMt', label: 'Dispatched MT', kind: 'number', sortable: true, align: 'right', width: 120 },
  { key: 'bottleneck', label: 'Bottleneck', kind: 'text', width: 150 },
  { key: 'billedRs', label: 'Billed (Rs)', kind: 'number', sortable: true, align: 'right', width: 130 },
  { key: 'collectedRs', label: 'Collected (Rs)', kind: 'number', sortable: true, align: 'right', width: 130 },
  { key: 'outstandingRs', label: 'Outstanding (Rs)', kind: 'number', sortable: true, align: 'right', width: 140 },
  { key: 'docketNo', label: 'Docket', kind: 'text', sortable: true, filter: true, width: 130 },
];

/** M14 home: every open order, its stage, its MT pipeline, money and red flags. */
export function OverviewPage({ role = 'Guest' }: { role?: string } = {}) {
  const money = can(role, 'money.view'); // Production: no Rs columns / totals (the server sends them empty too)
  const dispatch = useAppDispatch();
  const st = useAppSelector((s) => s.ops.tables[TABLE_ID]) ?? initialTable;
  const [stats, setStats] = useState<OverviewStats | null>(null);
  const [flags, setFlags] = useState<OrderFlag[] | null>(null);
  const [masterFlags, setMasterFlags] = useState<MasterFlag[]>([]);
  const [states, setStates] = useState<StateSummaryRow[] | null>(null);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);

  const load = useCallback(async () => {
    const [s, f, mf, st] = await Promise.all([overviewStatsAction(), listFlagsAction(), masterFlagsAction(), stateSummaryAction()]);
    if (s.success) setStats(s.data);
    if (f.success) setFlags(f.data);
    if (mf.success) setMasterFlags(mf.data);
    if (st.success) setStates(st.data);
    setError(!s.success ? s.error : !f.success ? f.error : '');
  }, []);
  useEffect(() => {
    void load();
  }, [load, reload]);

  const columns = useMemo(
    () =>
      COLUMNS.filter((c) => money || !isMoneyKey(c.key)).map((c) => {
        if (c.key === 'poNumber')
          return {
            ...c,
            render: (r: OverviewRow) => (
              <span className="inline-flex items-center gap-1">
                <a href={`/orders/${r.id}`} className="font-semibold text-blue-700 hover:underline">{r.poNumber}</a>
                {r.rework && <span className="rounded bg-violet-50 px-1 text-[10px] font-semibold text-violet-700" title={r.rework === 'Rework' ? 'Rework order (cost on the parent order)' : 'An open rework order hangs on this order'}>{r.rework}</span>}
                <BomChip orderId={r.id} />
              </span>
            ),
          };
        if (c.key === 'flags')
          return {
            ...c,
            render: (r: OverviewRow) =>
              r.flags ? (
                <span className={`rounded px-1.5 py-0.5 text-xs font-semibold tabular-nums ${r.highFlags ? 'bg-rose-50 text-rose-700' : 'bg-amber-50 text-amber-700'}`}>{r.flags}</span>
              ) : (
                <span className="text-slate-300">0</span>
              ),
          };
        if (c.key === 'bottleneck')
          return { ...c, render: (r: OverviewRow) => (r.bottleneck ? `${r.bottleneck.toLowerCase()} · ${fmtNum(r.bottleneckDays, 1)} d` : '–') };
        if (c.key === 'daysLate') return { ...c, render: (r: OverviewRow) => (r.daysLate ? <span className="font-semibold text-rose-700">{r.daysLate}</span> : '') };
        return c;
      }),
    [],
  );

  const activeStage = st.filters.status?.length === 1 ? st.filters.status[0] : null;
  const showClosed = st.extra.closed === '1';
  // Closed / short-closed / cancelled / superseded stages only with "Include closed orders" (Puja 06-12-2026).
  const funnel = stats?.funnel.filter((f) => showClosed || !CLOSED_STATUSES.includes(f.status)) ?? [];
  const tallyMoney = stats?.moneySource === 'Tally';
  const moneyNote = stats ? (tallyMoney ? `Tally – receivable T10 as on ${stats.moneyAsOn ?? '–'}; billed / collected since ${stats.moneyFrom ?? '–'}` : 'App invoices / collections (Tally not loaded)') : '';
  const maxOrders = Math.max(1, ...funnel.map((f) => f.orders));
  // Open orders / Balance MT: the table below with no filter = exactly the open orders (its line repeats the totals).
  const showOpenOrders = () => {
    dispatch(opsActions.clearFilters({ id: TABLE_ID }));
    dispatch(opsActions.setExtra({ id: TABLE_ID, key: 'closed', value: null }));
    dispatch(opsActions.setExtra({ id: TABLE_ID, key: 'flagged', value: null }));
    document.getElementById('ct-orders')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900">Control Tower</h1>
          <p className="mt-0.5 text-[13px] text-slate-500">Every open order from PO to collection: stage, tonnage, money and what is overdue.</p>
        </div>
        <Button variant="outline" onClick={() => setReload((n) => n + 1)}>
          <RefreshCw /> Refresh
        </Button>
      </div>
      <FormError error={error} />

      <div className="flex flex-wrap gap-3">
        {/* Tile rule (Puja 06-12-2026): Open orders / Balance MT list the open orders in the table below (filters cleared);
            every other tile opens its own list (/drill/<key>) whose total equals the tile. */}
        <Kpi label="Open orders" value={stats ? fmtNum(stats.openOrders, 0) : '–'} onClick={showOpenOrders} />
        <Kpi label="Balance MT in pipeline" value={stats ? `${fmtNum(stats.pipelineMt, 1)} of ${fmtNum(stats.orderedMt, 1)} ordered` : '–'} onClick={showOpenOrders} />
        <Kpi label="MT dispatched this month" value={stats ? fmtNum(stats.dispatchedThisMonthMt, 1) : '–'} tone="green" href={drillHref('dispatched-month', HERE)} />
        {money && (
          <>
            <Kpi label="Billed (Rs)" value={stats ? `${fmtNum(stats.billedRs, 0)}${stats.billedMt != null ? ` · ${fmtNum(stats.billedMt, 1)} MT` : ' · MT –'}` : '–'} href={drillHref('billed', HERE)} />
            <Kpi label="Collected (Rs)" value={stats ? fmtNum(stats.collectedRs, 0) : '–'} tone="green" href={drillHref('collected', HERE)} />
            <Kpi label="Outstanding (Rs)" value={stats ? `${fmtNum(stats.outstandingRs, 0)} · ${stats.outstandingOrders} orders` : '–'} tone="amber" href={drillHref('receivable', HERE, { by: 'order', tile: 'outstanding' })} />
            <Kpi label="Overdue (Rs)" value={stats ? fmtNum(stats.overdueRs, 0) : '–'} tone={stats?.overdueRs ? 'red' : undefined} href={drillHref('overdue', HERE, { by: 'order' })} />
          </>
        )}
        <Kpi
          label="Red flags"
          value={stats ? `${fmtNum(stats.flags, 0)}${stats.highFlags ? ` · ${stats.highFlags} high` : ''}` : '–'}
          tone={stats?.highFlags ? 'red' : stats?.flags ? 'amber' : undefined}
          active={st.extra.flagged === '1'}
          onClick={() => dispatch(opsActions.setExtra({ id: TABLE_ID, key: 'flagged', value: st.extra.flagged === '1' ? null : '1' }))}
        />
        <Kpi
          label="Production entries to map"
          value={stats ? fmtNum(stats.unmappedProduction, 0) : '–'}
          tone={stats?.unmappedProduction ? 'amber' : undefined}
          href="/production/daily/map"
        />
        <Kpi
          label="Drawings awaiting client approval > 7 d"
          value={stats ? fmtNum(stats.approvalOverdue, 0) : '–'}
          tone={stats?.approvalOverdue ? 'amber' : undefined}
          href={drillHref('drawings-awaiting', HERE)}
        />
      </div>

      <section className="rounded-xl border border-slate-200 bg-white p-4">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900">Orders by stage</h2>
          <label className="flex items-center gap-2 text-xs text-slate-600">
            <input
              type="checkbox"
              checked={showClosed}
              onChange={(e) => dispatch(opsActions.setExtra({ id: TABLE_ID, key: 'closed', value: e.target.checked ? '1' : null }))}
            />
            Include closed orders
          </label>
        </div>
        {stats && (
          <p className={`mb-2 text-xs ${stats.stageCheck.ok ? 'text-emerald-700' : 'font-semibold text-rose-700'}`}>
            Stages total = Open orders {stats.stageCheck.ok ? '✓' : '✗'} · {fmtNum(stats.stageCheck.stagesOrders, 0)} orders / {fmtNum(stats.stageCheck.stagesMt, 1)} balance MT in the stages vs {fmtNum(stats.openOrders, 0)} open / {fmtNum(stats.pipelineMt, 1)} MT
            {stats.reworkOpen ? ` · ${stats.reworkOpen} open rework order(s) shown as a flag, not a stage` : ''}
            {!stats.stageCheck.ok && stats.stageCheck.offenders.length > 0 && (
              <> · not in a stage: {stats.stageCheck.offenders.slice(0, 10).map((o, i) => <span key={o.id}>{i ? ', ' : ''}<a className="underline" href={`/orders/${o.id}`}>{o.po}</a> ({o.status})</span>)}</>
            )}
          </p>
        )}
        {money && stats && <p className="mb-2 text-[11px] text-slate-500">Money: {moneyNote}. Tile and table line use the same source; the table line counts only the orders listed{tallyMoney && stats.outstandingUnmatched > 0 ? `, and Rs ${fmtNum(stats.outstandingUnmatched, 0)} of the Tally receivable is not matched to any app order (Accounts → sales map)` : ''}.</p>}
        <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-8">
          {funnel.map((f) => {
            const active = activeStage === f.status;
            return (
              <button
                key={f.status}
                type="button"
                aria-pressed={active}
                disabled={f.orders === 0 && !active}
                onClick={() => dispatch(opsActions.setFilter({ id: TABLE_ID, key: 'status', values: active ? [] : [f.status] }))}
                className={`rounded-lg border px-3 py-2 text-left transition-colors disabled:cursor-default disabled:opacity-50 ${
                  active ? 'border-blue-500 bg-blue-50' : 'border-slate-200 hover:border-blue-300'
                }`}
              >
                <div className="truncate text-[11px] font-medium text-slate-500">{f.status}</div>
                <div className="mt-0.5 flex items-baseline gap-1.5">
                  <span className="text-lg font-semibold tabular-nums text-slate-900">{f.orders}</span>
                  <span className="text-[11px] tabular-nums text-slate-500">{fmtNum(f.mt, 1)} balance MT</span>
                </div>
                <div className="mt-1 h-1 rounded-full bg-slate-100">
                  <div className="h-full rounded-full bg-blue-600" style={{ width: `${(f.orders / maxOrders) * 100}%` }} />
                </div>
              </button>
            );
          })}
        </div>
      </section>

      <div id="ct-orders" style={{ scrollMarginTop: 12 }}>
      <ServerTable<OverviewRow, OverviewMeta>
        tableId={TABLE_ID}
        columns={columns}
        rowId={(r) => String(r.id)}
        fetchPage={listOverviewAction}
        fetchFacet={listOverviewFacetAction}
        reloadToken={reload}
        rowClassName={(r) => (r.highFlags ? 'bg-rose-50/40' : undefined)}
        searchPlaceholder="Search PO, client, docket, stage"
        header={({ meta, total }) => (
          <p className="text-xs text-slate-500">
            {fmtNum(total, 0)} {showClosed ? 'orders' : 'open orders'} · {fmtNum(meta?.orderedMt, 1)} MT ordered · {fmtNum(meta?.dispatchedMt, 1)} MT dispatched · {fmtNum(meta?.balanceMt, 1)} balance MT
            {money ? ` · Rs ${fmtNum(meta?.outstandingRs, 0)} outstanding on ${fmtNum(meta?.outstandingOrders ?? 0, 0)} of these orders (${meta?.moneySource === 'Tally' ? 'Tally T10' : 'app invoices'})` : ''}
            {money && stats && meta ? (
              <span className="block text-[11px] text-slate-500" id="ct-outstanding-gap">
                {outstandingGap({ tile: stats.outstandingRs, line: meta.outstandingRs ?? 0, lineOrders: meta.outstandingOrders ?? 0, unmatched: stats.outstandingUnmatched, source: stats.moneySource, closedIncluded: showClosed })}
              </span>
            ) : null}
          </p>
        )}
      />
      </div>

      {isAdminRole(role) && <PoProfitPanel reloadToken={reload} />}

      <section className="rounded-xl border border-slate-200 bg-white p-4">
        <h2 className="mb-1 text-sm font-semibold text-slate-900">Red flags</h2>
        <p className="mb-2 text-xs text-slate-500">Thresholds are set on Planning Settings. The same list is sent by the daily alert.</p>
        {masterFlags.length > 0 && (
          <ul className="mb-2 divide-y divide-rose-100 rounded-lg border border-rose-200 bg-rose-50">
            {masterFlags.map((f) => (
              <li key={`${f.code}|${f.title}`} className="px-3 py-2 text-sm">
                <span className="font-semibold text-rose-800">{f.title}</span>{' '}
                <a href={f.href} className="text-xs font-medium text-blue-700 hover:underline">{f.action ?? 'Costing Master'}</a>
                <p className="text-xs text-rose-900">{f.detail}</p>
              </li>
            ))}
          </ul>
        )}
        {flags ? <FlagList flags={flags} empty="Nothing is overdue." /> : <p className="text-sm text-slate-500">Loading…</p>}
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-4">
        <h2 className="mb-1 text-sm font-semibold text-slate-900">State-wise orders in hand and dispatches</h2>
        <p className="mb-2 text-xs text-slate-500">State of the project / delivery on the order (cancelled and superseded orders left out).</p>
        {!states ? (
          <p className="text-sm text-slate-500">Loading…</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
                  <th className="py-1.5 pr-3">State</th>
                  <th className="py-1.5 pr-3 text-right">Orders</th>
                  <th className="py-1.5 pr-3 text-right">Open</th>
                  <th className="py-1.5 pr-3 text-right">In hand MT</th>
                  <th className="py-1.5 pr-3 text-right">Dispatched MT</th>
                  <th className="py-1.5 pr-3 text-right">This month MT</th>
                  {money && <th className="py-1.5 text-right">Billed (Rs)</th>}
                </tr>
              </thead>
              <tbody>
                {states.map((r) => (
                  <tr key={r.state ?? '-'} className="border-b border-slate-100">
                    <td className="py-1.5 pr-3">{r.state ?? <span className="font-semibold text-rose-700">State missing</span>}</td>
                    <td className="py-1.5 pr-3 text-right tabular-nums">{r.orders}</td>
                    <td className="py-1.5 pr-3 text-right tabular-nums">{r.openOrders}</td>
                    <td className="py-1.5 pr-3 text-right tabular-nums">{fmtNum(r.inHandMt, 2)}</td>
                    <td className="py-1.5 pr-3 text-right tabular-nums">{fmtNum(r.dispatchedMt, 2)}</td>
                    <td className="py-1.5 pr-3 text-right tabular-nums">{fmtNum(r.dispatchedThisMonthMt, 2)}</td>
                    {money && <td className="py-1.5 text-right tabular-nums">{fmtNum(r.billedRs, 0)}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
