'use client';

import { isAdminRole } from '@/lib/auth/session';
import { useMemo, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { ServerTable, Kpi, fmtNum } from '@/components/ServerTable';
import { useUrlFilter } from '@/components/hub/TileFilter';
import { filterHeading } from '@/lib/ui/drill';
import { FormError } from '@/components/Modal';
import { Button } from '@/components/ui/button';
import type { DataColumn } from '@/components/data-table/types';
import {
  listLegacyDiffsAction,
  listLegacyDiffsFacetAction,
  listLegacyItemsAction,
  listLegacyItemsFacetAction,
  rerunLegacyDiffsAction,
  setLegacyItemStatusAction,
  updateLegacyDiffAction,
} from '@/app/actions/legacy';
import { DIFF_COLUMNS, type DiffViewRow, type RuleSummaryRow, type SourceCountRow } from '../types';
import type { ItemViewRow } from '../server/items';
import { HIST_VIEWS } from '../historyViews';
import { LegacyHistoryTable } from './LegacyHistoryTable';
import { S11PowerBiPanel } from '@/modules/powerbi/ui/S11PowerBiPanel';
import type { S11Overview } from '@/modules/powerbi/types';

type Tab = string;

const ITEM_COLUMNS: DataColumn<ItemViewRow>[] = [
  { key: 'itemCode', label: 'Item code', kind: 'text', sortable: true, sticky: true, width: 100 },
  { key: 'markNo', label: 'Mark', kind: 'text', sortable: true, width: 120 },
  { key: 'sectionLabel', label: 'Section', kind: 'text', filter: true, width: 140 },
  { key: 'lengthMm', label: 'Length mm', kind: 'number', sortable: true, align: 'right', width: 90 },
  { key: 'description', label: 'Description', kind: 'text', width: 220 },
  { key: 'stdKgPerM', label: 'Std kg/m', kind: 'number', align: 'right', width: 80 },
  { key: 'stdUnitWt', label: 'Std unit wt (calc.)', kind: 'number', sortable: true, align: 'right', width: 120 },
  { key: 'legacyUnitWt', label: 'Legacy wt (median)', kind: 'number', align: 'right', width: 120 },
  { key: 'status', label: 'Status', kind: 'text', sortable: true, filter: true, width: 120, edit: 'select', options: ['ACTIVE', 'TO_VERIFY'] },
  { key: 'statusReason', label: 'Why', kind: 'text', filter: true, width: 240 },
  { key: 'altCodes', label: 'Merged 8b codes', kind: 'text', width: 130 },
  { key: 'hasDrawing', label: 'Drawing (S2)', kind: 'text', filter: true, width: 100 },
  { key: 'links', label: 'Legacy rows', kind: 'number', sortable: true, align: 'right', width: 100 },
  { key: 'confirmedBy', label: 'Confirmed', kind: 'text', width: 150 },
];

export function LegacyPage({
  role,
  counts,
  rules,
  masters,
  history,
  s11,
}: {
  role: string;
  s11?: S11Overview;
  history?: Record<string, number>;
  counts: SourceCountRow[];
  rules: RuleSummaryRow[];
  masters: { items: Record<string, number>; parties: number; aliases: number; machines: Record<string, number>; sections: { rawMaterial: boolean; locked: boolean; n: number }[] };
}) {
  const isAdmin = isAdminRole(role);
  // Tile rule (Puja 06-12-2026): tiles open the tab that lists their rows; the tab is in the URL (Back keeps it).
  const [tabQ, setTabQ] = useUrlFilter('tab');
  const tab: Tab = tabQ || 'counts';
  const setTab = (k: Tab) => setTabQ(k === 'counts' ? '' : k);
  const [reload, setReload] = useState(0);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [running, setRunning] = useState(false);

  const diffColumns = useMemo(() => DIFF_COLUMNS.map((c) => (c.edit ? { ...c, canEdit: () => isAdmin } : c)), [isAdmin]);
  const itemColumns = useMemo(() => ITEM_COLUMNS.map((c) => (c.edit ? { ...c, canEdit: (r: ItemViewRow) => isAdmin && r.status !== 'NO_STD_WEIGHT' } : c)), [isAdmin]);

  const totalFile = counts.reduce((a, c) => a + c.rowsInFile, 0);
  const totalLoaded = counts.reduce((a, c) => a + c.rowsLoaded, 0);
  const tabs: [Tab, string][] = [
    ['counts', 'Count report'],
    ['rules', 'Difference rules'],
    ['diffs', 'Differences'],
    ['items', 'Item master'],
    ...HIST_VIEWS.map((v): [Tab, string] => [v.key, v.label]),
    ...(s11 ? [['s11', 'S11 Power BI'] as [Tab, string]] : []),
  ];

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">Legacy data</h1>
        <p className="text-xs text-slate-500">
          Past Ceebuild sheets loaded as-is (read-only, every row and column as text with source file, tab and row). New logic (IS weights, masters) is
          built in new tables linked to the legacy row; old vs new differences are listed below for review (open / accepted / corrected). Legacy values
          are never overwritten.
        </p>
      </div>
      {message && <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-800">{message}</div>}
      <FormError error={error} />
      <div className="flex flex-wrap gap-3">
        <Kpi label="Rows in files" value={fmtNum(totalFile, 0)} onClick={() => setTab('counts')} active={tab === 'counts'} />
        <Kpi label="Rows loaded" value={fmtNum(totalLoaded, 0)} tone={totalFile === totalLoaded ? 'green' : 'red'} onClick={() => setTab('counts')} active={tab === 'counts'} />
        <Kpi label="Items (To verify)" value={`${fmtNum(Object.values(masters.items).reduce((a, b) => a + b, 0), 0)} (${fmtNum(masters.items.TO_VERIFY ?? 0, 0)})`} tone={masters.items.TO_VERIFY ? 'amber' : undefined} onClick={() => setTab('items')} active={tab === 'items'} />
        <Kpi label="Parties / aliases" value={`${masters.parties} / ${masters.aliases}`} />
        <Kpi label="Open differences" value={fmtNum(rules.reduce((a, r) => a + r.open, 0), 0)} tone="amber" onClick={() => setTab('rules')} active={tab === 'rules'} />
        {history?.orders ? <Kpi label="Past orders (linked to app)" value={`${fmtNum(history.orders, 0)} (${fmtNum(history.linked ?? 0, 0)})`} onClick={() => setTab('orders')} active={tab === 'orders'} /> : null}
        {history?.dispatch ? (
          <a href="/admin/legacy/dispatch-po" title="Confirm the suggested PO or enter the customer PO (bulk)">
            <Kpi label="Dispatch lines – PO to be updated (confirmed)" value={`${fmtNum(history.dispatch, 0)} – ${fmtNum(history.po_to_update ?? 0, 0)} (${fmtNum(history.po_confirmed ?? 0, 0)})`} tone={history.po_to_update ? 'amber' : undefined} />
            <span className="mt-1 block text-[11px] font-semibold text-blue-700 underline">Confirm PO →</span>
          </a>
        ) : null}
        {history?.ob_provisional ? <Kpi label="JW opening balance provisional" value={fmtNum(history.ob_provisional, 0)} tone="amber" onClick={() => setTab('jwOpening')} active={tab === 'jwOpening'} /> : null}
      </div>
      <div className="flex flex-wrap gap-1 border-b border-slate-200">
        {tabs.map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => setTab(k)}
            className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium ${tab === k ? 'border-slate-900 text-slate-900' : 'border-transparent text-slate-500 hover:text-slate-800'}`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'counts' && (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <p className="px-3 pt-2 text-sm font-semibold text-slate-800" data-tile-heading>
            {filterHeading('Rows loaded', counts.length, { figure: `${fmtNum(totalLoaded, 0)} of ${fmtNum(totalFile, 0)} rows in files`, noun: ['source', 'sources'], filter: 'count report' })}
          </p>
          <table className="min-w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs font-semibold text-slate-500">
              <tr>
                <th className="px-3 py-2">Source</th>
                <th className="px-3 py-2">File / tab</th>
                <th className="px-3 py-2">Legacy table</th>
                <th className="px-3 py-2">Snapshot</th>
                <th className="px-3 py-2 text-right">Rows in file</th>
                <th className="px-3 py-2 text-right">Rows loaded</th>
                <th className="px-3 py-2 text-right">Columns</th>
                <th className="px-3 py-2">Exceptions (reason: rows)</th>
              </tr>
            </thead>
            <tbody>
              {counts.map((c) => (
                <tr key={c.id} className={`border-t border-slate-100 align-top ${c.status === 'EXCLUDED' ? 'bg-slate-50 text-slate-400' : ''}`}>
                  <td className="px-3 py-2 font-semibold">
                    {c.sourceCode}
                    {c.status === 'EXCLUDED' && (
                      <div className="mt-1 inline-block rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600" title={c.statusReason ?? ''}>
                        EXCLUDED
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-2 text-xs">
                    {c.sourceFile}
                    <div className="text-slate-500">{c.sourceTab}</div>
                  </td>
                  <td className="px-3 py-2 font-mono text-xs">{c.legacyTable}</td>
                  <td className="px-3 py-2 text-xs">{c.snapshotDate ?? ''}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{fmtNum(c.rowsInFile, 0)}</td>
                  <td className={`px-3 py-2 text-right tabular-nums ${c.rowsLoaded === c.rowsInFile ? 'text-emerald-700' : 'font-bold text-rose-700'}`}>{fmtNum(c.rowsLoaded, 0)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{c.columns}</td>
                  <td className="px-3 py-2 text-xs">
                    {c.exceptions.length === 0 ? <span className="text-slate-400">none</span> : c.exceptions.map((e) => <div key={e.reason}>{e.reason}: {fmtNum(e.count, 0)}</div>)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="px-3 py-2 text-[11px] text-slate-500">
            EXCLUDED sources (Puja&apos;s derived workbook, 01-12-2026) stay stored but no view, difference rule or screen uses them; the app computes those
            figures itself. Excluded rows (S4 formula residue / no planning no) are listed under exceptions and are not in the views.
            S5–S8 and S10 (not S9) and Tally are loaded the same way when access is given: <code>scripts/legacy_load.ts</code> (dry-run first, then <code>--apply</code>). S11 (Power BI) is
            extracted automatically – see the &quot;S11 Power BI&quot; tab.
          </p>
        </div>
      )}

      {tab === 'rules' && (
        <div className="flex flex-col gap-2">
          {isAdmin && (
            <div>
              <Button
                disabled={running}
                onClick={async () => {
                  setRunning(true);
                  setError('');
                  const r = await rerunLegacyDiffsAction();
                  setRunning(false);
                  if (!r.success) return setError(r.error);
                  setMessage(`Differences re-run: ${r.data.total} found. Reload the page for the rule counts.`);
                  setReload((n) => n + 1);
                }}
              >
                <RefreshCw className={running ? 'animate-spin' : ''} /> Re-run differences
              </Button>
            </div>
          )}
          <p className="text-sm font-semibold text-slate-800" data-tile-heading>
            {filterHeading('Open differences', rules.length, { figure: `${fmtNum(rules.reduce((a, r) => a + r.open, 0), 0)} open`, noun: ['rule', 'rules'], filter: 'per difference rule (open them under Differences)' })}
          </p>
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
            <table className="min-w-full text-sm">
              <thead className="bg-slate-50 text-left text-xs font-semibold text-slate-500">
                <tr>
                  <th className="px-3 py-2">Rule</th>
                  <th className="px-3 py-2">What</th>
                  <th className="px-3 py-2">Flag when</th>
                  <th className="px-3 py-2">State</th>
                  <th className="px-3 py-2 text-right">Open</th>
                  <th className="px-3 py-2 text-right">Accepted</th>
                  <th className="px-3 py-2 text-right">Corrected</th>
                  <th className="px-3 py-2">Needs / note</th>
                </tr>
              </thead>
              <tbody>
                {rules.map((r) => (
                  <tr key={r.code} className={`border-t border-slate-100 ${r.status === 'ACTIVE' ? '' : 'text-slate-400'}`}>
                    <td className="px-3 py-2 font-semibold">{r.code}</td>
                    <td className="px-3 py-2">{r.title}</td>
                    <td className="px-3 py-2 text-xs">{r.flagWhen}</td>
                    <td className="px-3 py-2 text-xs">{r.status === 'ACTIVE' ? (r.lastRunAt ? `Run ${new Date(r.lastRunAt).toLocaleDateString('en-IN')}` : 'Not run') : r.status === 'MERGED' ? 'Merged' : 'Pending source – not yet run'}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{r.status === 'ACTIVE' ? r.open : '–'}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{r.status === 'ACTIVE' ? r.accepted : '–'}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{r.status === 'ACTIVE' ? r.corrected : '–'}</td>
                    <td className="px-3 py-2 text-xs">{r.needs}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'diffs' && (
        <ServerTable<DiffViewRow>
          tableId="legacyDiffs"
          columns={diffColumns}
          rowId={(r) => String(r.id)}
          reloadToken={reload}
          fetchPage={listLegacyDiffsAction}
          fetchFacet={listLegacyDiffsFacetAction}
          searchPlaceholder="Search key, field, value"
          onEdit={async (row, column, value) => {
            const r = await updateLegacyDiffAction(row.id, column.key, value);
            if (!r.success) {
              setError(r.error);
              return false;
            }
            setError('');
            return true;
          }}
          header={({ total }) => (
            <div className="flex flex-wrap items-center gap-3">
              <Kpi label="Differences (filtered)" value={fmtNum(total, 0)} />
              <span className="text-xs text-slate-500">{isAdmin ? 'Filter by rule / status; write remarks, then set accepted or corrected.' : 'Only Admins can review differences.'}</span>
            </div>
          )}
        />
      )}

      {tab === 's11' && s11 && <S11PowerBiPanel data={s11} isAdmin={isAdmin} />}

      {HIST_VIEWS.some((v) => v.key === tab) &&<LegacyHistoryTable key={tab} viewKey={tab} isAdmin={isAdmin} />}

      {tab === 'items' && (
        <ServerTable<ItemViewRow>
          tableId="legacyItems"
          columns={itemColumns}
          rowId={(r) => String(r.id)}
          reloadToken={reload}
          fetchPage={listLegacyItemsAction}
          fetchFacet={listLegacyItemsFacetAction}
          searchPlaceholder="Search code, mark, description"
          onEdit={async (row, _column, value) => {
            const r = await setLegacyItemStatusAction(row.id, value);
            if (!r.success) {
              setError(r.error);
              return false;
            }
            setError('');
            return true;
          }}
          header={({ total }) => (
            <div className="flex flex-wrap items-center gap-3">
              <Kpi label="Items (filtered)" value={fmtNum(total, 0)} />
              <span className="text-xs text-slate-500">
                Key = mark + section + length. Unit weight is always calculated (section kg/m × length / 1000). &quot;To verify&quot; items are blocked from new indents until an Admin sets them ACTIVE.
              </span>
            </div>
          )}
        />
      )}
    </div>
  );
}
