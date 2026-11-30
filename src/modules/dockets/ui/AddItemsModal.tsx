'use client';

import { useEffect, useRef, useState, type ClipboardEvent } from 'react';
import { ChevronDown, Plus, Search, Trash2, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { FINISHES, FINISH_LABEL, FINISH_NOT_SPECIFIED } from '@/lib/finish';
import {
  emptyItemRow,
  mergePastedRows,
  parsePastedRows,
  setRowField,
  toItemPayloads,
  type ItemRowField,
  type NewItemRow,
} from '../addItems';

export interface DocketOption {
  docketNoQtnNo: string;
  partyName: string | null;
}

interface Props {
  /** Pre-selected docket (the one open in the drawer / selected in the table), if any. */
  initial: DocketOption | null;
  ourItemNames: readonly string[];
  onClose: () => void;
  /** Called after a save with the docket and the number of items created. */
  onSaved: (docketNo: string, count: number) => void;
}

const input =
  'h-8 w-full rounded-md border border-border bg-background px-2 text-xs text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-blue-500 focus-visible:ring-[3px] focus-visible:ring-blue-500/20';
const neutralButton =
  'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-border bg-background px-2.5 text-[13px] font-medium text-foreground outline-none hover:bg-muted focus-visible:ring-[3px] focus-visible:ring-ring/50 active:translate-y-px disabled:opacity-50';

const COLUMNS: Array<{ field: ItemRowField; label: string; width: string; placeholder?: string }> = [
  { field: 'itemNameParty', label: "Party's item name *", width: 'min-w-[260px]', placeholder: 'As in the enquiry – paste Excel rows here' },
  { field: 'qty', label: 'Qty', width: 'w-20' },
  { field: 'uom', label: 'Unit', width: 'w-20', placeholder: 'Nos / Set / MT' },
  { field: 'ourItemName', label: 'Our item name', width: 'w-44' },
  { field: 'size', label: 'Size', width: 'w-32' },
  { field: 'finish', label: 'Finish', width: 'w-40' },
  { field: 'hsn', label: 'HSN', width: 'w-24', placeholder: 'optional' },
];

/** "Add Item": choose a docket, type or paste rows, save them to it (no prices – drafts follow). */
export function AddItemsModal({ initial, ourItemNames, onClose, onSaved }: Props) {
  const [docket, setDocket] = useState<DocketOption | null>(initial);
  const [rows, setRows] = useState<NewItemRow[]>([emptyItemRow()]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, saving]);

  const update = (index: number, field: ItemRowField, value: string) =>
    setRows((prev) => prev.map((r, i) => (i === index ? setRowField(r, field, value) : r)));

  // A block copied from Excel (tabs / several lines) fills this row and the ones below.
  const onPaste = (index: number, field: ItemRowField) => (e: ClipboardEvent<HTMLInputElement>) => {
    const text = e.clipboardData.getData('text');
    if (!text || (!text.includes('\t') && !/\r?\n./.test(text.trim()))) return;
    const pasted = parsePastedRows(text, ourItemNames, field);
    if (!pasted.length) return;
    e.preventDefault();
    setRows((prev) => mergePastedRows(prev, index, pasted));
    setError(null);
  };

  const filled = rows.filter((r) => r.itemNameParty.trim()).length;

  const save = async () => {
    setError(null);
    if (!docket) return setError('Choose the docket.');
    const { items, error: rowError } = toItemPayloads(rows);
    if (rowError) return setError(rowError);
    setSaving(true);
    try {
      const res = await fetch('/api/items', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ docketNoQtnNo: docket.docketNoQtnNo, items }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data?.error || 'Could not save the items.');
        return;
      }
      onSaved(docket.docketNoQtnNo, Array.isArray(data?.items) ? data.items.length : items.length);
    } catch {
      setError('Could not reach the server.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 p-4 pt-[8vh]" onMouseDown={(e) => e.target === e.currentTarget && !saving && onClose()}>
      <div role="dialog" aria-modal="true" aria-labelledby="add-items-title" className="console flex w-full max-w-6xl flex-col rounded-lg border border-border bg-card text-foreground shadow-xl">
        <div className="flex h-12 shrink-0 items-center justify-between border-b border-border bg-muted/50 px-4">
          <h2 id="add-items-title" className="text-base font-bold tracking-tight">
            Add items to a docket
          </h2>
          <button type="button" onClick={onClose} disabled={saving} aria-label="Close" className="flex size-7 items-center justify-center rounded-md text-foreground/70 hover:bg-muted">
            <X size={16} />
          </button>
        </div>

        <div className="flex flex-col gap-4 p-4">
          <label className="flex max-w-xl flex-col gap-1 text-xs font-semibold text-foreground/80">
            Docket
            <DocketPicker value={docket} onChange={setDocket} />
          </label>

          <div className="overflow-x-auto rounded-md border border-border">
            <table className="w-full border-separate border-spacing-0 text-left text-xs">
              <thead>
                <tr>
                  <th className="h-8 w-8 border-b border-border bg-muted px-2 text-[11px] font-semibold text-foreground/70">#</th>
                  {COLUMNS.map((c) => (
                    <th key={c.field} className={cn('h-8 border-b border-border bg-muted px-1.5 text-[11px] font-semibold uppercase tracking-wide text-foreground/70', c.width)}>
                      {c.label}
                    </th>
                  ))}
                  <th className="h-8 w-9 border-b border-border bg-muted" />
                </tr>
              </thead>
              <tbody>
                {rows.map((row, i) => (
                  <tr key={i}>
                    <td className="border-b border-border px-2 text-[11px] tabular-nums text-muted-foreground">{i + 1}</td>
                    {COLUMNS.map((c) => (
                      <td key={c.field} className="border-b border-border px-1 py-1">
                        {c.field === 'ourItemName' ? (
                          <select value={row.ourItemName} onChange={(e) => update(i, 'ourItemName', e.target.value)} className={input} aria-label={`Our item name, row ${i + 1}`}>
                            <option value="">—</option>
                            {ourItemNames.map((o) => (
                              <option key={o} value={o}>
                                {o}
                              </option>
                            ))}
                          </select>
                        ) : c.field === 'finish' ? (
                          <select
                            value={row.finish}
                            onChange={(e) => update(i, 'finish', e.target.value)}
                            className={cn(input, !row.finish && row.itemNameParty.trim() && 'border-amber-400 text-amber-700')}
                            title={row.finish ? (row.finishTouched ? 'Set by you' : "Read from the party's wording") : FINISH_NOT_SPECIFIED}
                            aria-label={`Finish, row ${i + 1}`}
                          >
                            <option value="">Not specified</option>
                            {FINISHES.map((f) => (
                              <option key={f} value={f}>
                                {FINISH_LABEL[f]}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <input
                            value={row[c.field] as string}
                            onChange={(e) => update(i, c.field, e.target.value)}
                            onPaste={onPaste(i, c.field)}
                            placeholder={i === 0 ? c.placeholder : undefined}
                            className={input}
                            aria-label={`${c.label.replace(' *', '')}, row ${i + 1}`}
                          />
                        )}
                      </td>
                    ))}
                    <td className="border-b border-border px-1">
                      <button
                        type="button"
                        onClick={() => setRows((prev) => (prev.length === 1 ? [emptyItemRow()] : prev.filter((_, k) => k !== i)))}
                        aria-label={`Remove row ${i + 1}`}
                        className="flex size-7 items-center justify-center rounded-md text-foreground/50 hover:bg-rose-50 hover:text-rose-600"
                      >
                        <Trash2 size={13} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex items-start justify-between gap-4">
            <button type="button" onClick={() => setRows((prev) => [...prev, emptyItemRow()])} className={neutralButton}>
              <Plus size={14} /> Add row
            </button>
            <p className="max-w-xl text-right text-[11px] leading-relaxed text-muted-foreground">
              Paste rows copied from Excel into any box (a header row such as Item name / Qty / Unit is understood). Finish is read from the party&apos;s
              wording – change it if needed; a blank finish is flagged on the offer. No price is entered here: draft prices are worked out after saving.
            </p>
          </div>

          {error && (
            <p role="alert" className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
              {error}
            </p>
          )}
        </div>

        <div className="flex h-14 shrink-0 items-center justify-end gap-2 border-t border-border bg-muted/50 px-4">
          <button type="button" onClick={onClose} disabled={saving} className={neutralButton}>
            Cancel
          </button>
          <button
            type="button"
            onClick={() => void save()}
            disabled={saving || !docket || filled === 0}
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md bg-[#0f62fe] px-3 text-[13px] font-semibold text-white outline-none hover:bg-[#0353e9] focus-visible:ring-[3px] focus-visible:ring-blue-500/40 active:translate-y-px disabled:opacity-50"
          >
            {saving ? 'Saving…' : filled ? `Save ${filled} item${filled === 1 ? '' : 's'}` : 'Save'}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Searchable docket dropdown (docket no. + party) backed by /api/dockets/options. */
function DocketPicker({ value, onChange }: { value: DocketOption | null; onChange: (d: DocketOption) => void }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [options, setOptions] = useState<DocketOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [highlight, setHighlight] = useState(0);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const ctrl = new AbortController();
    const t = setTimeout(() => {
      setLoading(true);
      fetch(`/api/dockets/options?q=${encodeURIComponent(query)}`, { signal: ctrl.signal })
        .then((r) => (r.ok ? r.json() : { dockets: [] }))
        .then((d) => {
          setOptions(Array.isArray(d?.dockets) ? d.dockets : []);
          setHighlight(0);
        })
        .catch(() => {})
        .finally(() => setLoading(false));
    }, 200);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [open, query]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!boxRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  const pick = (d: DocketOption) => {
    onChange(d);
    setOpen(false);
    setQuery('');
  };

  return (
    <div ref={boxRef} className="relative font-normal">
      {open ? (
        <div className="relative">
          <Search size={13} className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') setHighlight((h) => Math.min(options.length - 1, h + 1));
              else if (e.key === 'ArrowUp') setHighlight((h) => Math.max(0, h - 1));
              else if (e.key === 'Enter' && options[highlight]) pick(options[highlight]);
              else if (e.key === 'Escape') setOpen(false);
              else return;
              e.preventDefault();
              e.stopPropagation();
            }}
            placeholder="Search docket no. or party…"
            className={cn(input, 'pl-7')}
            role="combobox"
            aria-expanded
            aria-controls="add-items-dockets"
          />
        </div>
      ) : (
        <button type="button" onClick={() => setOpen(true)} className={cn(input, 'flex items-center justify-between text-left')}>
          <span className={cn('truncate', !value && 'text-muted-foreground')}>
            {value ? (
              <>
                <span className="font-semibold">{value.docketNoQtnNo}</span>
                {value.partyName ? ` · ${value.partyName}` : ''}
              </>
            ) : (
              'Choose a docket…'
            )}
          </span>
          <ChevronDown size={14} className="shrink-0 text-muted-foreground" />
        </button>
      )}
      {open && (
        <ul id="add-items-dockets" role="listbox" className="absolute z-10 mt-1 max-h-64 w-full overflow-y-auto rounded-md border border-border bg-popover p-1 text-xs shadow-md">
          {loading && options.length === 0 && <li className="px-2 py-1.5 text-muted-foreground">Searching…</li>}
          {!loading && options.length === 0 && <li className="px-2 py-1.5 text-muted-foreground">No dockets found</li>}
          {options.map((d, i) => (
            <li
              key={d.docketNoQtnNo}
              role="option"
              aria-selected={value?.docketNoQtnNo === d.docketNoQtnNo}
              onMouseDown={(e) => {
                e.preventDefault();
                pick(d);
              }}
              onMouseEnter={() => setHighlight(i)}
              className={cn('flex cursor-pointer gap-2 truncate rounded px-2 py-1.5', i === highlight && 'bg-muted', value?.docketNoQtnNo === d.docketNoQtnNo && 'text-[#0f62fe]')}
            >
              <span className="shrink-0 font-semibold tabular-nums">{d.docketNoQtnNo}</span>
              <span className="truncate text-foreground/70">{d.partyName}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
