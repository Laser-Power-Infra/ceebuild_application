'use client';

import { useMemo, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronDown, ChevronRight, Copy, Download } from 'lucide-react';
import { exportFileName } from '@/lib/ui/template';
import { alertMatrix, alertTotals, sortAlertRows, toTsv, type AlertColumnBase, type AlertRow, type SortDir } from '@/lib/ui/alertTable';

export interface AlertColumn<R extends AlertRow> extends AlertColumnBase<R> {
  /** Cell content on screen (default: the plain value). */
  render?: (row: R) => ReactNode;
}

const TONES = {
  red: { box: 'border-rose-200 bg-rose-50', title: 'text-rose-700', note: 'text-slate-700', btn: 'border-rose-200 text-rose-800 hover:bg-rose-100' },
  amber: { box: 'border-amber-200 bg-amber-50', title: 'text-amber-800', note: 'text-amber-900', btn: 'border-amber-200 text-amber-900 hover:bg-amber-100' },
} as const;

/**
 * Red / amber alert that lists items as a compact table (display only): collapsible header, sortable
 * columns, total row, first `pageSize` rows with "Show all (N)", Copy table (TSV) and Download Excel.
 */
export function AlertTable<R extends AlertRow>({
  title,
  note,
  columns,
  rows,
  tone = 'red',
  exportName,
  pageSize = 10,
  defaultSort,
  serial = true,
  totalLabel = 'Total',
  defaultOpen = true,
  className = '',
}: {
  title: ReactNode;
  note?: ReactNode;
  columns: AlertColumn<R>[];
  rows: R[];
  tone?: keyof typeof TONES;
  exportName?: string;
  pageSize?: number;
  defaultSort?: { key: string; dir: SortDir };
  /** Show a "#" serial column. */
  serial?: boolean;
  totalLabel?: string;
  defaultOpen?: boolean;
  className?: string;
}) {
  const t = TONES[tone];
  const [open, setOpen] = useState(defaultOpen);
  const [all, setAll] = useState(false);
  const [sort, setSort] = useState<{ key: string; dir: SortDir } | null>(defaultSort ?? null);
  const [copied, setCopied] = useState('');

  const sorted = useMemo(() => sortAlertRows(rows, columns.find((c) => c.key === sort?.key), sort?.dir ?? 'asc'), [rows, columns, sort]);
  const totals = useMemo(() => alertTotals(columns, rows), [columns, rows]);
  const shown = all ? sorted : sorted.slice(0, pageSize);
  const matrix = () => alertMatrix(columns, sorted, { serial, totalLabel });

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(toTsv(matrix()));
      setCopied('Copied');
    } catch {
      setCopied('Copy failed');
    }
    setTimeout(() => setCopied(''), 2000);
  };
  const exportExcel = async () => {
    const XLSX = await import('xlsx');
    const ws = XLSX.utils.aoa_to_sheet(matrix());
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Sheet1');
    XLSX.writeFile(wb, exportFileName(exportName ?? 'alert', new Date(Date.now() + 5.5 * 3_600_000).toISOString()));
  };
  const clickSort = (key: string) =>
    setSort((s) => (s?.key === key ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: 'asc' }));

  const firstLabelCol = columns.findIndex((c) => !c.total);
  const btn = `inline-flex h-7 items-center gap-1 rounded border bg-white px-2 text-xs font-semibold ${t.btn}`;

  return (
    <div className={`rounded border px-3 py-2 text-sm ${t.box} ${className}`}>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={`mr-auto inline-flex items-center gap-1 text-left font-bold ${t.title}`} onClick={() => setOpen((o) => !o)} aria-expanded={open}>
          {open ? <ChevronDown className="h-4 w-4 shrink-0" /> : <ChevronRight className="h-4 w-4 shrink-0" />}
          <span>{title}</span>
        </button>
        {open && rows.length > 0 && (
          <>
            {copied && <span className="text-xs text-slate-600">{copied}</span>}
            <button type="button" className={btn} onClick={() => void copy()} title="Copy the table (tab separated) to paste in Excel / mail">
              <Copy className="h-3 w-3" /> Copy table
            </button>
            <button type="button" className={btn} onClick={() => void exportExcel()}>
              <Download className="h-3 w-3" /> Download Excel
            </button>
          </>
        )}
      </div>
      {open && (
        <>
          {note && <div className={`mt-1 text-xs ${t.note}`}>{note}</div>}
          {rows.length > 0 && (
            <div className="mt-2 overflow-auto rounded border border-slate-200 bg-white">
              <table data-no-autosearch className="min-w-full text-xs">
                <thead className="bg-slate-50 text-left text-slate-600">
                  <tr>
                    {serial && <th className="w-8 px-2 py-1 text-right">#</th>}
                    {columns.map((c) => (
                      <th key={c.key} className={`whitespace-nowrap px-2 py-1 font-semibold ${c.align === 'right' ? 'text-right' : 'text-left'}`}>
                        {c.sortable ? (
                          <button type="button" className="inline-flex items-center gap-1 hover:text-slate-900" onClick={() => clickSort(c.key)}>
                            {c.header}
                            {sort?.key === c.key ? sort.dir === 'asc' ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" /> : <ArrowUpDown className="h-3 w-3 opacity-40" />}
                          </button>
                        ) : (
                          c.header
                        )}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {shown.map((r, i) => (
                    <tr key={i} className={`border-t border-slate-100 align-top ${i % 2 ? 'bg-slate-50/60' : 'bg-white'}`}>
                      {serial && <td className="px-2 py-1 text-right tabular-nums text-slate-500">{i + 1}</td>}
                      {columns.map((c) => {
                        const v = c.value ? c.value(r) : (r[c.key] as ReactNode);
                        return (
                          <td key={c.key} className={`px-2 py-1 ${c.align === 'right' ? 'text-right tabular-nums' : ''}`}>
                            {c.render ? c.render(r) : typeof v === 'number' ? v.toLocaleString('en-IN') : (v ?? '')}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
                {totals && (
                  <tfoot>
                    <tr className="border-t border-slate-300 bg-slate-100 font-semibold">
                      {serial && <td className="px-2 py-1" />}
                      {columns.map((c, i) => (
                        <td key={c.key} className={`px-2 py-1 ${c.align === 'right' ? 'text-right tabular-nums' : ''}`}>
                          {c.total ? totals[c.key].toLocaleString('en-IN') : i === firstLabelCol ? totalLabel : ''}
                        </td>
                      ))}
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          )}
          {rows.length > pageSize && (
            <button type="button" className="mt-1 text-xs font-semibold text-blue-700 hover:underline" onClick={() => setAll((a) => !a)}>
              {all ? `Show first ${pageSize}` : `Show all (${rows.length})`}
            </button>
          )}
        </>
      )}
    </div>
  );
}
