'use client';

import { Fragment, useMemo, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, Download, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { fmtNum } from '@/components/ServerTable';
import { applyFilters, sumOf } from '@/lib/tableFilter';

// Client-side table for the indent, RM receipt and cutting plan screens (Puja 28-11): sort on any
// column, combinable filters (select per column, length range, quick toggles), totals that follow
// the filtered rows, and export of the filtered view to Excel.

export interface FtCol<T> {
  key: string;
  label: string;
  /** Value used to sort, filter and export. */
  value: (r: T) => string | number | null;
  render?: (r: T) => ReactNode;
  align?: 'left' | 'right';
  /** select: one value per column; range: min / max (numbers). */
  filter?: 'select' | 'range';
  /** Several values per row for a select filter (e.g. the items behind a line). */
  values?: (r: T) => string[];
  /** Sum in the totals row. */
  total?: boolean;
  decimals?: number;
  /** Exported but not shown. */
  exportOnly?: boolean;
  /** Shown but not exported (e.g. buttons). */
  noExport?: boolean;
}

export interface FtToggle<T> {
  key: string;
  label: string;
  test: (r: T) => boolean;
}

type Sort = { key: string; dir: 'asc' | 'desc' } | null;

const cmp = (a: string | number | null, b: string | number | null) => {
  if (a === null || a === '') return b === null || b === '' ? 0 : 1;
  if (b === null || b === '') return -1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a).localeCompare(String(b), 'en', { numeric: true });
};

export function FilterTable<T>({
  rows,
  cols,
  toggles = [],
  rowKey,
  fileName,
  empty = 'Nothing to show.',
  expand,
  select,
  initialSort = null,
}: {
  rows: T[];
  cols: FtCol<T>[];
  toggles?: FtToggle<T>[];
  rowKey: (r: T) => string | number;
  fileName: string;
  empty?: string;
  /** Drill-down shown under a row when it is opened. */
  expand?: (r: T) => ReactNode;
  /** Row selection (bulk actions). */
  select?: { selected: Set<number>; onChange: (s: Set<number>) => void; id: (r: T) => number };
  initialSort?: Sort;
}) {
  const [selects, setSelects] = useState<Record<string, string>>({});
  const [ranges, setRanges] = useState<Record<string, { min: string; max: string }>>({});
  const [toggleOn, setToggleOn] = useState<Record<string, boolean>>({});
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<Sort>(initialSort);
  const [open, setOpen] = useState<Set<string | number>>(new Set());

  const options = useMemo(() => {
    const o: Record<string, string[]> = {};
    for (const c of cols)
      if (c.filter === 'select') {
        const set = new Set<string>();
        for (const r of rows) for (const v of c.values ? c.values(r) : [String(c.value(r) ?? '')]) if (v !== '') set.add(v);
        o[c.key] = [...set].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
      }
    return o;
  }, [rows, cols]);

  const filtered = useMemo(() => {
    const f = applyFilters(rows, cols, { selects, ranges, toggles: toggleOn, search }, toggles);
    if (!sort) return f;
    const c = cols.find((x) => x.key === sort.key);
    if (!c) return f;
    return [...f].sort((a, b) => (sort.dir === 'asc' ? 1 : -1) * cmp(c.value(a), c.value(b)));
  }, [rows, cols, selects, ranges, toggleOn, search, toggles, sort]);

  const shown = cols.filter((c) => !c.exportOnly);
  const active = Object.values(selects).some(Boolean) || Object.values(ranges).some((r) => r.min !== '' || r.max !== '') || Object.values(toggleOn).some(Boolean) || !!search;
  const clear = () => {
    setSelects({});
    setRanges({});
    setToggleOn({});
    setSearch('');
  };

  const exportXlsx = async () => {
    const XLSX = await import('xlsx');
    const ex = cols.filter((c) => !c.noExport);
    const data = filtered.map((r) => Object.fromEntries(ex.map((c) => [c.label, c.value(r) ?? ''])));
    const totals = Object.fromEntries(ex.map((c, i) => [c.label, c.total ? sumOf(filtered, c.value) : i === 0 ? 'TOTAL (filtered)' : '']));
    const ws = XLSX.utils.json_to_sheet([...data, totals], { header: ex.map((c) => c.label) });
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Filtered');
    const filters = [
      ...Object.entries(selects).filter(([, v]) => v).map(([k, v]) => `${cols.find((c) => c.key === k)?.label}: ${v}`),
      ...Object.entries(ranges).filter(([, v]) => v.min !== '' || v.max !== '').map(([k, v]) => `${cols.find((c) => c.key === k)?.label}: ${v.min || '…'} – ${v.max || '…'}`),
      ...toggles.filter((t) => toggleOn[t.key]).map((t) => t.label),
      ...(search ? [`Search: ${search}`] : []),
    ];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Filters'], ...(filters.length ? filters : ['none']).map((f) => [f]), [], ['Rows', filtered.length], ['Exported', new Date().toLocaleString('en-IN')]]), 'Filters');
    XLSX.writeFile(wb, `${fileName}.xlsx`);
  };

  const allSel = select && filtered.length > 0 && filtered.every((r) => select.selected.has(select.id(r)));

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-end gap-2 text-xs">
        <input className="h-8 w-40 rounded border border-slate-300 px-2" placeholder="Search…" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search rows" />
        {cols
          .filter((c) => c.filter === 'select' && (options[c.key]?.length ?? 0) > 1)
          .map((c) => (
            <select
              key={c.key}
              aria-label={`Filter ${c.label}`}
              className={`h-8 max-w-[220px] rounded border px-1 ${selects[c.key] ? 'border-blue-500 bg-blue-50' : 'border-slate-300'}`}
              value={selects[c.key] ?? ''}
              onChange={(e) => setSelects((s) => ({ ...s, [c.key]: e.target.value }))}
            >
              <option value="">{c.label}: all</option>
              {options[c.key].map((o) => (
                <option key={o} value={o}>
                  {o}
                </option>
              ))}
            </select>
          ))}
        {cols
          .filter((c) => c.filter === 'range')
          .map((c) => (
            <span key={c.key} className="flex items-center gap-1">
              <span className="text-slate-500">{c.label}</span>
              {(['min', 'max'] as const).map((m) => (
                <input
                  key={m}
                  type="number"
                  aria-label={`${c.label} ${m}`}
                  placeholder={m}
                  className="h-8 w-20 rounded border border-slate-300 px-1"
                  value={ranges[c.key]?.[m] ?? ''}
                  onChange={(e) => setRanges((r) => ({ ...r, [c.key]: { min: r[c.key]?.min ?? '', max: r[c.key]?.max ?? '', [m]: e.target.value } }))}
                />
              ))}
            </span>
          ))}
        {toggles.map((t) => (
          <label key={t.key} className="flex h-8 items-center gap-1 rounded border border-slate-300 px-2">
            <input type="checkbox" checked={!!toggleOn[t.key]} onChange={(e) => setToggleOn((s) => ({ ...s, [t.key]: e.target.checked }))} />
            {t.label}
          </label>
        ))}
        {active && (
          <button type="button" onClick={clear} className="flex h-8 items-center gap-1 rounded px-2 text-slate-600 hover:text-rose-700">
            <X className="h-3.5 w-3.5" /> Clear
          </button>
        )}
        <div className="flex-1" />
        <span className="text-slate-500">
          {filtered.length} of {rows.length} rows
        </span>
        <Button variant="outline" size="sm" onClick={() => void exportXlsx()} title="Export the filtered rows to Excel">
          <Download /> Excel
        </Button>
      </div>
      <div className="overflow-x-auto">
        <table className="min-w-full text-sm">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-left text-xs text-slate-500">
              {select && (
                <th className="px-2 py-2">
                  <input
                    type="checkbox"
                    aria-label="Select all filtered rows"
                    checked={!!allSel}
                    onChange={(e) => {
                      const s = new Set(select.selected);
                      for (const r of filtered) e.target.checked ? s.add(select.id(r)) : s.delete(select.id(r));
                      select.onChange(s);
                    }}
                  />
                </th>
              )}
              {expand && <th className="w-6" />}
              {shown.map((c) => (
                <th key={c.key} className={`whitespace-nowrap px-3 py-2 font-semibold ${c.align === 'right' ? 'text-right' : ''}`}>
                  <button
                    type="button"
                    className="inline-flex items-center gap-0.5 hover:text-slate-900"
                    onClick={() => setSort((s) => (s?.key === c.key ? (s.dir === 'asc' ? { key: c.key, dir: 'desc' } : null) : { key: c.key, dir: 'asc' }))}
                  >
                    {c.label}
                    {sort?.key === c.key && (sort.dir === 'asc' ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />)}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 && (
              <tr>
                <td colSpan={shown.length + (select ? 1 : 0) + (expand ? 1 : 0)} className="px-3 py-6 text-center text-slate-500">
                  {rows.length ? 'No row matches the filters.' : empty}
                </td>
              </tr>
            )}
            {filtered.map((r) => {
              const k = rowKey(r);
              const isOpen = open.has(k);
              return (
                <Fragment key={k}>
                  <tr className="border-b border-slate-100 align-top last:border-0">
                    {select && (
                      <td className="px-2 py-2">
                        <input
                          type="checkbox"
                          aria-label="Select row"
                          checked={select.selected.has(select.id(r))}
                          onChange={(e) => {
                            const s = new Set(select.selected);
                            e.target.checked ? s.add(select.id(r)) : s.delete(select.id(r));
                            select.onChange(s);
                          }}
                        />
                      </td>
                    )}
                    {expand && (
                      <td className="py-2 pl-2">
                        <button
                          type="button"
                          aria-label={isOpen ? 'Hide details' : 'Show details'}
                          className="text-slate-400 hover:text-slate-800"
                          onClick={() =>
                            setOpen((s) => {
                              const n = new Set(s);
                              if (n.has(k)) n.delete(k);
                              else n.add(k);
                              return n;
                            })
                          }
                        >
                          {isOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                        </button>
                      </td>
                    )}
                    {shown.map((c) => {
                      const v = c.value(r);
                      return (
                        <td key={c.key} className={`px-3 py-2 ${c.align === 'right' ? 'text-right tabular-nums' : ''}`}>
                          {c.render ? c.render(r) : typeof v === 'number' ? fmtNum(v, c.decimals ?? 0) : (v ?? '–')}
                        </td>
                      );
                    })}
                  </tr>
                  {expand && isOpen && (
                    <tr className="border-b border-slate-100 bg-slate-50/60">
                      <td colSpan={shown.length + (select ? 1 : 0) + 1} className="px-6 py-2">
                        {expand(r)}
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
          {filtered.length > 0 && shown.some((c) => c.total) && (
            <tfoot>
              <tr className="border-t-2 border-slate-300 bg-slate-50 font-semibold">
                {select && <td />}
                {expand && <td />}
                {shown.map((c, i) => (
                  <td key={c.key} className={`px-3 py-2 ${c.align === 'right' ? 'text-right tabular-nums' : ''}`}>
                    {c.total ? fmtNum(sumOf(filtered, c.value), c.decimals ?? 0) : i === 0 ? `Total${active ? ' (filtered)' : ''}` : ''}
                  </td>
                ))}
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </div>
  );
}
