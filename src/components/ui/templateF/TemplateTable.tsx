'use client';

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown, Download, Filter, Search, X } from 'lucide-react';
import {
  autoFilter,
  BLANK,
  cellText,
  distinctValues,
  exportFileName,
  exportMatrix,
  fmtKg,
  filterRows,
  searchRows,
  sortRows,
  TONE_ROW,
  withTotals,
  type TColumn,
  type TileDef,
  type TRow,
} from '@/lib/ui/templateF';
import { TemplateTiles } from './TemplateTiles';
import { filterHeading } from '@/lib/ui/drill';
import { TemplateBreadcrumb } from './TemplateBreadcrumb';

export type TemplateRow = TRow & {
  /** Rendered cells (links, badges, inputs); falls back to the plain value. */
  cells?: Record<string, ReactNode>;
  /** Row action button(s), shown in the last column ("button at row end"). */
  action?: ReactNode;
};

export interface TemplateTableProps {
  columns: TColumn[];
  rows: TemplateRow[];
  /** Show Rs (tiles, money columns, export) – money roles only. */
  money?: boolean;
  /** Tiles above the table; a click filters to rows tagged with the tile key (breadcrumb + Back). */
  tiles?: TileDef[];
  /** Column keys summed into the tiles' kg / Rs when a tile does not give them. */
  kgKey?: string;
  rsKey?: string;
  /** Label of the unfiltered level in the breadcrumb. */
  rootLabel?: string;
  /** Excel file base name. */
  exportName: string;
  searchPlaceholder?: string;
  empty?: string;
  /** Extra controls in the toolbar (left of Export). */
  toolbar?: ReactNode;
  actionLabel?: string;
  /** Rows rendered before "Show all" (large lists stay fast on phones). */
  pageSize?: number;
  maxHeight?: string;
  initialTile?: string | null;
  /** Controlled tile selection (optional). */
  tile?: string | null;
  onTileChange?: (key: string | null) => void;
  /** Smaller text for dense factory lists. */
  dense?: boolean;
}

/**
 * Table of Puja's templates (common_ui.table): search box, column filters, sort, Excel export, sticky header,
 * row action at the row end, horizontal scroll on phone. Optional tiles on top filter the rows (breadcrumb + Back).
 * Works from server pages too: rows / cells / actions are plain data and React nodes.
 */
export function TemplateTable(p: TemplateTableProps) {
  const money = !!p.money;
  const columns = useMemo(() => p.columns.filter((c) => money || !c.money), [p.columns, money]);
  const [q, setQ] = useState('');
  const [filters, setFilters] = useState<Record<string, string[]>>({});
  const [sort, setSort] = useState<{ key: string | null; dir: 'asc' | 'desc' }>({ key: null, dir: 'asc' });
  const [tileState, setTileState] = useState<string | null>(p.initialTile ?? null);
  const tile = p.tile !== undefined ? p.tile : tileState;
  const setTile = (k: string | null) => {
    setTileState(k);
    p.onTileChange?.(k);
  };
  const [showAll, setShowAll] = useState(false);
  const [openFilter, setOpenFilter] = useState<string | null>(null);
  const pageSize = p.pageSize ?? 200;

  const tiles = useMemo(() => (p.tiles ? withTotals(p.tiles, p.rows, p.kgKey, p.rsKey) : null), [p.tiles, p.rows, p.kgKey, p.rsKey]);
  const filterable = useMemo(() => new Set(columns.filter((c) => (c.filter === undefined ? autoFilter(p.rows, c.key) : c.filter)).map((c) => c.key)), [columns, p.rows]);

  const visible = useMemo(() => {
    let r = tile ? p.rows.filter((x) => x.tags?.includes(tile)) : p.rows;
    r = searchRows(r, q, columns.map((c) => c.key));
    r = filterRows(r, filters);
    return sortRows(r, sort.key, sort.dir);
  }, [p.rows, tile, q, filters, sort, columns]);
  const shown = showAll ? visible : visible.slice(0, pageSize);
  const hasAction = p.rows.some((r) => r.action !== undefined && r.action !== null);
  const activeFilters = Object.entries(filters).filter(([, v]) => v.length);
  const activeTile = tiles?.find((t) => t.key === tile) ?? null;
  const tileLabel = activeTile?.label;

  const exportXlsx = async () => {
    const XLSX = await import('xlsx');
    const ws = XLSX.utils.aoa_to_sheet(exportMatrix(columns, visible, money));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Sheet1');
    XLSX.writeFile(wb, exportFileName(p.exportName));
  };

  const align = (c: TColumn) => (c.align === 'right' ? 'text-right' : c.align === 'center' ? 'text-center' : 'text-left');
  const text = p.dense ? 'text-xs' : 'text-sm';

  return (
    <div className="space-y-2">
      {tiles && tiles.length > 0 && (
        <>
          <TemplateTiles tiles={tiles} money={money} active={tile} onSelect={setTile} />
          {tile && <TemplateBreadcrumb trail={[{ label: p.rootLabel ?? 'All', onClick: () => setTile(null) }, { label: tileLabel ?? tile }]} onBack={() => setTile(null)} />}
          {activeTile && (
            // Tile rule (Puja 06-12-2026): the filtered list repeats tile + figure + rows; a 0 tile says why.
            <p className="text-xs font-semibold text-slate-800" data-tile-heading>
              {filterHeading(activeTile.label, activeTile.count ?? 0, { figure: activeTile.kg != null ? fmtKg(activeTile.kg) : null })}
              {!activeTile.count && <span className="ml-2 font-normal text-amber-700">Why 0: no row of this list is “{activeTile.label}”{p.empty ? ` – ${p.empty}` : ''}</span>}
            </p>
          )}
        </>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <label className="relative flex min-w-[180px] flex-1 items-center sm:max-w-xs">
          <Search className="pointer-events-none absolute left-2 h-3.5 w-3.5 text-slate-400" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={p.searchPlaceholder ?? 'Search'}
            className="h-9 w-full rounded-lg border border-slate-300 bg-white pl-7 pr-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            aria-label="Search the table"
          />
        </label>
        {activeFilters.map(([k, v]) => (
          <button
            key={k}
            type="button"
            onClick={() => setFilters({ ...filters, [k]: [] })}
            className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-blue-800"
            title="Remove this filter"
          >
            {columns.find((c) => c.key === k)?.label}: {v.length === 1 ? v[0] : `${v.length} values`} <X className="h-3 w-3" />
          </button>
        ))}
        <div className="flex-1" />
        {p.toolbar}
        <span className="text-[11px] text-slate-500">
          {visible.length.toLocaleString('en-IN')} of {p.rows.length.toLocaleString('en-IN')}
        </span>
        <button type="button" onClick={() => void exportXlsx()} className="inline-flex h-9 items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50">
          <Download className="h-3.5 w-3.5" /> Export Excel
        </button>
      </div>
      <div className="overflow-auto rounded-xl border border-slate-200 bg-white" style={{ maxHeight: p.maxHeight ?? '70vh' }}>
        <table data-no-autosearch className={`min-w-full ${text}`}>
          <thead>
            <tr>
              {columns.map((c) => (
                <th key={c.key} className={`sticky top-0 z-10 whitespace-nowrap border-b border-slate-200 bg-slate-50 px-4 py-2 text-xs font-semibold text-slate-500 ${align(c)}`}>
                  <span className="inline-flex items-center gap-1">
                    {c.sort === false ? (
                      c.label
                    ) : (
                      <button
                        type="button"
                        className="inline-flex items-center gap-0.5 hover:text-slate-900"
                        onClick={() => setSort(sort.key !== c.key ? { key: c.key, dir: 'asc' } : sort.dir === 'asc' ? { key: c.key, dir: 'desc' } : { key: null, dir: 'asc' })}
                        title="Sort"
                      >
                        {c.label}
                        {sort.key === c.key ? sort.dir === 'asc' ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" /> : <ArrowUpDown className="h-3 w-3 opacity-30" />}
                      </button>
                    )}
                    {filterable.has(c.key) && (
                      <ColumnFilter
                        open={openFilter === c.key}
                        onOpen={(o) => setOpenFilter(o ? c.key : null)}
                        values={distinctValues(p.rows, c.key)}
                        selected={filters[c.key] ?? []}
                        onChange={(v) => setFilters({ ...filters, [c.key]: v })}
                      />
                    )}
                  </span>
                </th>
              ))}
              {hasAction && <th className="sticky top-0 z-10 whitespace-nowrap border-b border-slate-200 bg-slate-50 px-4 py-2 text-right text-xs font-semibold text-slate-500">{p.actionLabel ?? 'Action'}</th>}
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.id} className={`border-t border-slate-100 align-top ${TONE_ROW[r.tone ?? 'neutral']}`}>
                {columns.map((c) => (
                  <td key={c.key} className={`px-4 py-2 text-slate-700 ${align(c)}`}>
                    {r.cells && c.key in r.cells ? r.cells[c.key] : cellText(r.values[c.key]) || '–'}
                  </td>
                ))}
                {hasAction && <td className="whitespace-nowrap px-4 py-2 text-right">{r.action}</td>}
              </tr>
            ))}
            {!shown.length && (
              <tr>
                <td colSpan={columns.length + (hasAction ? 1 : 0)} className="px-4 py-6 text-center text-slate-500">
                  {p.empty ?? 'Nothing in this selection.'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {visible.length > pageSize && (
        <button type="button" className="text-xs font-semibold text-blue-700 underline" onClick={() => setShowAll(!showAll)}>
          {showAll ? `Show first ${pageSize}` : `Show all ${visible.length.toLocaleString('en-IN')} rows`}
        </button>
      )}
    </div>
  );
}

function ColumnFilter({ open, onOpen, values, selected, onChange }: { open: boolean; onOpen: (o: boolean) => void; values: string[]; selected: string[]; onChange: (v: string[]) => void }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [find, setFind] = useState('');
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open, onOpen]);
  const list = find ? values.filter((v) => v.toLowerCase().includes(find.toLowerCase())) : values;
  return (
    <span ref={ref} className="relative normal-case">
      <button type="button" onClick={() => onOpen(!open)} className={`rounded p-0.5 ${selected.length ? 'bg-blue-100 text-blue-700' : 'text-slate-400 hover:text-slate-700'}`} title="Filter this column">
        <Filter className="h-3 w-3" />
      </button>
      {open && (
        <span className="absolute left-0 top-5 z-30 block w-56 rounded-lg border border-slate-200 bg-white p-2 text-left font-normal shadow-lg">
          {values.length > 8 && <input value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find value" className="mb-1 h-7 w-full rounded border border-slate-300 px-2 text-xs" />}
          <span className="block max-h-56 overflow-auto">
            {list.map((v) => (
              <label key={v} className="flex items-center gap-2 px-1 py-0.5 text-xs text-slate-700 hover:bg-slate-50">
                <input type="checkbox" checked={selected.includes(v)} onChange={(e) => onChange(e.target.checked ? [...selected, v] : selected.filter((x) => x !== v))} />
                <span className={v === BLANK ? 'italic text-slate-400' : ''}>{v}</span>
              </label>
            ))}
          </span>
          <span className="mt-1 flex justify-between border-t border-slate-100 pt-1 text-[11px]">
            <button type="button" className="text-blue-700" onClick={() => onChange([])}>Clear</button>
            <button type="button" className="text-slate-600" onClick={() => onOpen(false)}>Close</button>
          </span>
        </span>
      )}
    </span>
  );
}
