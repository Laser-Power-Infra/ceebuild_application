'use client';

import { useMemo, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown, Download, Filter } from 'lucide-react';
import { distinctValues, exportFileName, exportMatrix, viewRows, type TableColumnDef, type TableRowData, type TemplateTone } from '@/lib/ui/template';

export type TemplateColumn = TableColumnDef;

export interface TemplateRow extends TableRowData {
  /** Rendered cells per column key (fallback: the plain value). Server components may pass JSX here. */
  cells?: Record<string, ReactNode>;
  /** Row action, shown as the last column ("button at row end"). */
  action?: ReactNode;
  /** Row colour: red = overdue / blocked, amber = due / warn, green = ok, blue = info. */
  tone?: TemplateTone;
  /** Optional anchor id (deep links like #pi-12). */
  id?: string;
}

const ROW_TONE: Record<TemplateTone, string> = { red: 'bg-rose-50/70', amber: 'bg-amber-50/70', green: '', blue: 'bg-blue-50/50', grey: '' };

/**
 * Template table (common_ui.table, Puja's UI templates rev 1): search box, column filters, sort,
 * export Excel, sticky header, row action at the end; scrolls horizontally on small screens.
 * Generic: columns + rows of plain `values` (search / filter / sort / export) with optional rendered `cells`.
 */
export function TemplateTable({
  columns,
  rows,
  exportName,
  empty = 'Nothing to show.',
  actionLabel = 'Action',
  maxHeight = '70vh',
  toolbar,
  initialSort,
}: {
  columns: TemplateColumn[];
  rows: TemplateRow[];
  /** File name base for "Export Excel" (omit to hide the button). */
  exportName?: string;
  empty?: ReactNode;
  actionLabel?: string;
  maxHeight?: string;
  /** Extra controls on the toolbar (right side). */
  toolbar?: ReactNode;
  initialSort?: { key: string; dir: 'asc' | 'desc' };
}) {
  const [q, setQ] = useState('');
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [showFilters, setShowFilters] = useState(false);
  const [sortKey, setSortKey] = useState<string | null>(initialSort?.key ?? null);
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>(initialSort?.dir ?? 'asc');
  const hasAction = rows.some((r) => r.action !== undefined && r.action !== null);
  const shown = useMemo(() => viewRows(rows, { q, filters, sortKey, sortDir, columns }), [rows, q, filters, sortKey, sortDir, columns]);
  const options = useMemo(() => Object.fromEntries(columns.filter((c) => c.filter === 'select').map((c) => [c.key, distinctValues(rows, c.key)])), [columns, rows]);
  const filtered = Object.values(filters).some(Boolean) || q.trim() !== '';

  const toggleSort = (k: string) => {
    if (sortKey !== k) {
      setSortKey(k);
      setSortDir('asc');
    } else if (sortDir === 'asc') setSortDir('desc');
    else setSortKey(null);
  };

  const exportExcel = async () => {
    const XLSX = await import('xlsx');
    const ws = XLSX.utils.aoa_to_sheet(exportMatrix(columns, shown));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Sheet1');
    XLSX.writeFile(wb, exportFileName(exportName ?? 'export', new Date(Date.now() + 5.5 * 3_600_000).toISOString()));
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search"
          aria-label="Search the table"
          className="h-9 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 sm:w-64"
        />
        <button
          type="button"
          onClick={() => setShowFilters((x) => !x)}
          aria-expanded={showFilters}
          className={`inline-flex h-9 items-center gap-1 rounded-lg border px-3 text-xs font-semibold ${showFilters || Object.values(filters).some(Boolean) ? 'border-blue-400 bg-blue-50 text-blue-800' : 'border-slate-300 bg-white text-slate-700'}`}
        >
          <Filter className="h-3 w-3" /> Column filters
        </button>
        {filtered && (
          <button type="button" className="text-xs text-slate-500 underline" onClick={() => (setQ(''), setFilters({}))}>
            clear
          </button>
        )}
        <span className="text-[11px] text-slate-500">
          {shown.length === rows.length ? `${rows.length} rows` : `${shown.length} of ${rows.length} rows`}
        </span>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {toolbar}
          {exportName && (
            <button type="button" onClick={() => void exportExcel()} className="inline-flex h-9 items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50">
              <Download className="h-3 w-3" /> Export Excel
            </button>
          )}
        </div>
      </div>
      <div className="overflow-auto rounded-xl border border-slate-200 bg-white" style={{ maxHeight }}>
        <table data-no-autosearch className="min-w-full text-sm">
          <thead className="sticky top-0 z-10 bg-slate-50 shadow-[0_1px_0_0_#e2e8f0]">
            <tr>
              {columns.map((c) => (
                <th key={c.key} className={`whitespace-nowrap px-4 py-2 text-xs font-semibold text-slate-500 ${c.align === 'right' ? 'text-right' : 'text-left'}`}>
                  {c.sort === false ? (
                    c.label
                  ) : (
                    <button type="button" onClick={() => toggleSort(c.key)} className="inline-flex items-center gap-1 hover:text-slate-900" title="Sort">
                      {c.label}
                      {sortKey === c.key ? sortDir === 'asc' ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" /> : <ArrowUpDown className="h-3 w-3 opacity-30" />}
                    </button>
                  )}
                </th>
              ))}
              {hasAction && <th className="px-4 py-2 text-left text-xs font-semibold text-slate-500">{actionLabel}</th>}
            </tr>
            {showFilters && (
              <tr>
                {columns.map((c) => (
                  <th key={c.key} className="px-4 pb-2 font-normal">
                    {c.filter === false ? null : c.filter === 'select' ? (
                      <select className="w-full min-w-20 rounded border border-slate-300 px-1 py-0.5 text-[11px]" value={filters[c.key] ?? ''} onChange={(e) => setFilters({ ...filters, [c.key]: e.target.value })} aria-label={`Filter ${c.label}`}>
                        <option value="">All</option>
                        {(options[c.key] ?? []).map((o) => (
                          <option key={o} value={o}>
                            {o}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input className="w-full min-w-16 rounded border border-slate-300 px-1 py-0.5 text-[11px]" value={filters[c.key] ?? ''} onChange={(e) => setFilters({ ...filters, [c.key]: e.target.value })} placeholder="filter" aria-label={`Filter ${c.label}`} />
                    )}
                  </th>
                ))}
                {hasAction && <th />}
              </tr>
            )}
          </thead>
          <tbody>
            {shown.length === 0 && (
              <tr>
                <td colSpan={columns.length + (hasAction ? 1 : 0)} className="px-4 py-6 text-center text-slate-500">
                  {rows.length === 0 ? empty : 'No row matches the search / filters.'}
                </td>
              </tr>
            )}
            {shown.map((r) => (
              <tr key={r.key} id={r.id} className={`border-t border-slate-100 align-top ${ROW_TONE[r.tone ?? 'grey']}`}>
                {columns.map((c) => (
                  <td key={c.key} className={`px-4 py-2 text-slate-700 ${c.align === 'right' ? 'text-right tabular-nums' : ''}`}>
                    {r.cells?.[c.key] ?? (r.values[c.key] === null || r.values[c.key] === undefined || r.values[c.key] === '' ? '–' : String(r.values[c.key]))}
                  </td>
                ))}
                {hasAction && <td className="px-4 py-2">{r.action}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
