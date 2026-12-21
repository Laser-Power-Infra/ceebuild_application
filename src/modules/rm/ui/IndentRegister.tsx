'use client';

import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import MultiSelectFilter from '@/components/ui/multi-select-filter';
import { indentRegisterAction } from '@/app/actions/rm';
import { INDENT_KIND_LABEL, REGISTER_EXCEL_HEAD, registerExcelRow, type RegisterRow, type RegisterStatus } from '@/lib/rm/indentRegister';
import {
  NO_REGISTER_FILTER,
  REGISTER_TABS,
  clearFacet,
  clearFilters,
  hasRegisterFilter,
  parseRegisterFilter,
  registerFilterChips,
  registerFilterText,
  registerView,
  withRegisterFilter,
  type Choice,
  type RegisterFilter,
} from '@/lib/rm/indentRegisterFilter';
import { Badge, type Tone } from './parts';

const TONE: Record<RegisterStatus, Tone> = { 'To buy': 'red', Ordered: 'blue', Received: 'green', 'Met from stock': 'slate', 'Part from stock': 'amber', 'Already cut': 'green', Hold: 'amber' };
const th = 'whitespace-nowrap px-2 py-1.5 text-left text-xs font-semibold uppercase tracking-wide text-slate-500';
const td = 'px-2 py-1.5 text-sm text-slate-800 align-top';
const box = 'h-7 rounded border border-slate-300 bg-white px-1.5 text-xs';
const on = 'border-blue-500 bg-blue-50';
const fmt = (n: number | null | undefined, d = 0) => (n == null ? '–' : n.toLocaleString('en-IN', { maximumFractionDigits: d, minimumFractionDigits: d }));
const mt = (kg: number) => fmt(kg / 1000, 3);
const dmy = (s: string | null) => (s ? s.slice(0, 10).split('-').reverse().join('-') : '–');

/**
 * RM indent register (Puja 11-12-2026): every line of every order's ISSUED indent (+ issued supplementary indents; a
 * draft never – it stays on the order's own RM Indent tab), lines met fully / partly from stock, pieces already cut for
 * the order and hold lines included. Tabs switch one table (All · To buy · Ordered · Received · Met from stock · Part
 * from stock · Already cut · Hold). Filters on top of the tabs (section, length, length type, indent no., indent type,
 * ordered to, supplier PO, mark, hold, due date, stock lot, MT, search – src/lib/rm/indentRegisterFilter.ts): the tab
 * counts, the totals and the Excel export follow them, the filter line shows them, the URL keeps them. Tracked by the
 * indent no. only – no party name / PO no. / docket no. `orderId` = one order (Order › RM indent).
 */
export function IndentRegisterTable({
  orderId,
  title,
  text,
  reloadKey,
  initialQuery,
}: {
  orderId?: number;
  title?: string;
  text?: string;
  reloadKey?: number;
  /** The page's search params (no flash of an unfiltered list); without it the URL is read after mount. */
  initialQuery?: Record<string, string | string[] | undefined>;
}) {
  const [rows, setRows] = useState<RegisterRow[] | null>(null);
  const [error, setError] = useState('');
  const [f, setF] = useState<RegisterFilter>(() => (initialQuery ? parseRegisterFilter(initialQuery) : NO_REGISTER_FILTER));
  const urlRead = useRef(!!initialQuery);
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
  // Filters from the URL (Back / a shared link keep them) …
  useEffect(() => {
    if (urlRead.current) return;
    urlRead.current = true;
    setF(parseRegisterFilter(window.location.search));
  }, []);
  // … and back into it (replace, so Back leaves the page with the filters it had). On the order page the link also opens
  // the RM Indent tab.
  useEffect(() => {
    if (!urlRead.current) return;
    const t = setTimeout(() => {
      const href = `${window.location.pathname}${window.location.search}${window.location.hash}`;
      const next = withRegisterFilter(href, f, orderId && (hasRegisterFilter(f) || f.tab !== 'All') ? { tab: 'indent' } : {});
      if (next !== href) window.history.replaceState(window.history.state, '', next);
    }, 250);
    return () => clearTimeout(t);
  }, [f, orderId]);

  const df = useDeferredValue(f);
  const view = useMemo(() => registerView(rows ?? [], df), [rows, df]);
  const { shown, counts, totals: tot, choices, sectionLabels } = view;
  const chips = registerFilterChips(f, sectionLabels);
  const set = (p: Partial<RegisterFilter>) => setF((x) => ({ ...x, ...p }));

  async function exportExcel() {
    const XLSX = await import('xlsx');
    const ws = XLSX.utils.aoa_to_sheet([[...REGISTER_EXCEL_HEAD], ...shown.map(registerExcelRow)]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'RM indent');
    const day = new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.aoa_to_sheet([
        ['Filters', registerFilterText(df, sectionLabels)],
        ['Lines', shown.length],
        ['Required (MT)', tot.requiredKg / 1000],
        ['From stock (MT)', tot.fromStockKg / 1000],
        ['Already cut (MT)', tot.alreadyCutKg / 1000],
        ['To buy (MT)', tot.toBuyKg / 1000],
        ['Exported', day.split('-').reverse().join('-')],
      ]),
      'Filters',
    );
    const who = orderId ? `-IND-${orderId}` : '';
    const what = df.tab === 'All' ? 'all' : df.tab.toLowerCase().replace(/\s+/g, '-');
    XLSX.writeFile(wb, `rm-indent${who}-${what}${hasRegisterFilter(df) ? '-filtered' : ''}-${day}.xlsx`);
  }

  const multi = (key: 'sec' | 'ltype' | 'ind' | 'oto' | 'po', label: string, cs: Choice[], hideWhenOne = false) => {
    if (hideWhenOne && cs.length < 2 && !f[key].length) return null;
    return (
      <div className="w-44">
        <MultiSelectFilter
          label={label}
          allLabel={`${label}: all`}
          options={cs.map((c) => c.value)}
          cascadedOptions={[]}
          selected={f[key]}
          onChange={(v) => set({ [key]: v } as Partial<RegisterFilter>)}
          counts={Object.fromEntries(cs.map((c) => [c.value, c.count]))}
          optionLabels={Object.fromEntries(cs.map((c) => [c.value, c.label]))}
          renderButtonLabel={(sel, all) => (sel.length === 0 ? all : sel.length === 1 ? `${label}: ${cs.find((c) => c.value === sel[0])?.label ?? sel[0]}` : `${label}: ${sel.length} selected`)}
          className={`h-7 text-xs ${f[key].length ? on : 'border-slate-300 bg-white'}`}
          panelClassName="w-72"
        />
      </div>
    );
  };
  const single = (key: 'ityp' | 'hold' | 'lot', label: string, cs: Choice[]) => (
    <select aria-label={label} className={`${box} max-w-[220px] ${f[key] ? on : ''}`} value={f[key] ?? ''} onChange={(e) => set({ [key]: e.target.value || null } as Partial<RegisterFilter>)}>
      <option value="">{label}: all</option>
      {cs.map((c) => (
        <option key={c.value} value={c.value}>
          {c.label} ({c.count})
        </option>
      ))}
    </select>
  );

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
          {REGISTER_TABS.map((t) => (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={f.tab === t}
              onClick={() => set({ tab: t })}
              className={`rounded-full border px-3 py-1 text-xs ${f.tab === t ? 'border-slate-800 bg-slate-800 text-white' : 'border-slate-300 bg-white text-slate-700'}`}
            >
              {t} · {counts[t]}
            </button>
          ))}
        </div>
        <button type="button" onClick={exportExcel} disabled={!shown.length} className="ml-auto rounded border border-emerald-600 bg-emerald-50 px-3 py-1.5 text-sm font-medium text-emerald-800 hover:bg-emerald-100 disabled:opacity-50">
          Export to Excel{hasRegisterFilter(f) ? ' (filtered)' : ''}
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 rounded border border-slate-200 bg-slate-50 p-2 text-xs" aria-label="Filters">
        {multi('sec', 'Section', choices.sec)}
        <span className="flex items-center gap-1">
          <span className="text-slate-500">Length mm</span>
          <NumBox label="Length from (mm)" placeholder="from" value={f.lmin} onChange={(n) => set({ lmin: n })} />
          <NumBox label="Length to (mm)" placeholder="to" value={f.lmax} onChange={(n) => set({ lmax: n })} />
        </span>
        {multi('ltype', 'Length type', choices.ltype)}
        {multi('ind', 'Indent no.', choices.ind, !!orderId)}
        {single('ityp', 'Indent type', choices.ityp)}
        {multi('oto', 'Ordered to', choices.oto)}
        {multi('po', 'Supplier PO', choices.po)}
        <input aria-label="Mark contains" className={`${box} w-24 ${f.mark ? on : ''}`} placeholder="Mark…" value={f.mark} onChange={(e) => set({ mark: e.target.value })} />
        {single('hold', 'Hold', choices.hold)}
        <span className="flex items-center gap-1" title="Due / delivery date of the line (lines without a date are left out while a date is set)">
          <span className="text-slate-500">Due</span>
          <input type="date" aria-label="Due from" className={`${box} ${f.dfrom ? on : ''}`} value={f.dfrom ?? ''} onChange={(e) => set({ dfrom: e.target.value || null })} />
          <input type="date" aria-label="Due to" className={`${box} ${f.dto ? on : ''}`} value={f.dto ?? ''} onChange={(e) => set({ dto: e.target.value || null })} />
        </span>
        {single('lot', 'Stock lot', choices.lot)}
        <span className="flex items-center gap-1">
          <span className="text-slate-500">Required MT</span>
          <NumBox label="Required MT from" placeholder="from" step="0.001" value={f.mtmin} onChange={(n) => set({ mtmin: n })} />
          <NumBox label="Required MT to" placeholder="to" step="0.001" value={f.mtmax} onChange={(n) => set({ mtmax: n })} />
        </span>
        <input aria-label="Search" className={`${box} w-56 ${f.q ? on : ''}`} placeholder="Search indent, section, mark, vendor, lot" value={f.q} onChange={(e) => set({ q: e.target.value })} />
        {hasRegisterFilter(f) && (
          <button type="button" onClick={() => setF(clearFilters)} className="flex h-7 items-center gap-1 rounded border border-rose-200 bg-white px-2 text-rose-700 hover:bg-rose-50">
            <X className="h-3.5 w-3.5" /> Clear filters
          </button>
        )}
      </div>

      {chips.length > 0 && (
        <div className="flex flex-wrap items-center gap-1 text-xs text-slate-600">
          <span className="font-medium">Filtered by:</span>
          {chips.map((c) => (
            <span key={c.facet} className="inline-flex items-center gap-1 rounded-full border border-blue-200 bg-blue-50 px-2 py-0.5 text-blue-800">
              {c.text}
              <button type="button" aria-label={`Remove filter ${c.text}`} onClick={() => setF((x) => clearFacet(x, c.facet))} className="text-blue-500 hover:text-rose-700">
                <X className="h-3 w-3" />
              </button>
            </span>
          ))}
        </div>
      )}

      <p className="text-xs text-slate-500">
        {shown.length} lines{rows && shown.length !== rows.length ? ` of ${rows.length}` : ''} · required <strong>{mt(tot.requiredKg)} MT</strong> = from stock <strong>{mt(tot.fromStockKg)} MT</strong> + already cut{' '}
        <strong>{mt(tot.alreadyCutKg)} MT</strong> + to buy <strong>{mt(tot.toBuyKg)} MT</strong>
        {shown.some((r) => r.boughtOut) && <> · steel only; {shown.filter((r) => r.boughtOut).length} bought-out items are in nos.</>}
      </p>
      {error ? (
        <p className="text-sm text-rose-700">{error}</p>
      ) : !rows ? (
        <p className="text-sm text-slate-500">Loading…</p>
      ) : !shown.length ? (
        <p className="text-sm text-slate-500">{rows.length ? 'No line matches the filters in this tab.' : 'No issued indent yet (a draft is shown on its order’s RM Indent tab until it is issued).'}</p>
      ) : (
        <div className="overflow-x-auto rounded border border-slate-200 bg-white">
          <table className="min-w-full">
            <thead className="bg-slate-50">
              <tr>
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
                <tr key={r.key} className={`border-t border-slate-100 ${r.status === 'Hold' ? 'bg-amber-50/50' : ''}`}>
                  <td className={td}>
                    <div className="whitespace-nowrap font-medium">
                      {orderId ? (
                        r.indentNo
                      ) : (
                        <a href={`/orders/${r.orderId}?tab=indent`} className="text-blue-700 hover:underline" title="Open the indent on its order">
                          {r.indentNo}
                        </a>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-500">{INDENT_KIND_LABEL[r.indentKind]}</div>
                  </td>
                  <td className={td}>
                    <div className="whitespace-nowrap">{r.sectionLabel}</div>
                    <div className="text-[11px] text-slate-500">{r.lengthType}</div>
                    {r.gmdStock && (
                      <div className="mt-0.5 text-[11px]" title="GMD physical stock (enquiry-to-quotation app), read-only. Qty = free of GMD valve bookings.">
                        <span className={r.gmdStock.tone === 'ok' ? 'text-emerald-700' : r.gmdStock.tone === 'unsure' ? 'text-amber-700' : 'text-slate-400'}>{r.gmdStock.text}</span>
                        {r.gmdStock.unsure && (
                          <a className="ml-1 font-semibold text-blue-700" href={`/fix?list=gmdstock&k=b${r.key.split('|')[2]}&back=${encodeURIComponent(`/orders/${r.orderId}?tab=indent`)}`}>
                            Fix
                          </a>
                        )}
                        {r.gmdStock.asOf && (
                          <div className="text-slate-400">GMD stock as of {new Date(r.gmdStock.asOf).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', hour: 'numeric', minute: '2-digit' })}</div>
                        )}
                      </div>
                    )}
                  </td>
                  <td className={`${td} text-right tabular-nums`}>{r.boughtOut ? '–' : fmt(r.lengthMm)}</td>
                  <td className={td}>
                    <Marks marks={r.marks} />
                  </td>
                  <td className={`${td} text-right tabular-nums`}>
                    <div className="whitespace-nowrap">
                      {fmt(r.qty)} {r.qtyUnit}
                    </div>
                    <div className="text-[11px] text-slate-500">{r.boughtOut ? (r.requiredKg > 0 ? `${fmt(r.requiredKg, 1)} kg` : 'weight not on BOM') : `${mt(r.requiredKg)} MT`}</div>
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
                    {r.toBuyKg > 0 || (r.boughtOut && r.qtyToBuy > 0) ? (
                      <>
                        <div className="whitespace-nowrap">
                          {fmt(r.qtyToBuy)} {r.qtyUnit}
                        </div>
                        {!r.boughtOut && <div className="text-[11px] text-slate-500">{mt(r.toBuyKg)} MT</div>}
                      </>
                    ) : (
                      '–'
                    )}
                  </td>
                  <td className={td}>
                    <Badge tone={TONE[r.status]}>{r.status}</Badge>
                    {r.status === 'Hold' && <div className="text-[11px] text-slate-500">{r.supplyStatus}</div>}
                    {r.boughtOut && !!r.qtyReceived && r.supplyStatus !== 'Received' && <div className="text-[11px] text-slate-500">received {fmt(r.qtyReceived)} nos</div>}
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

const numOrNull = (s: string): number | null => {
  const t = s.trim();
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 ? n : null;
};

/** A number box that keeps what is typed ("1." while typing) and reports the number (or null when empty / not a number). */
function NumBox({ value, onChange, label, placeholder, step }: { value: number | null; onChange: (n: number | null) => void; label: string; placeholder: string; step?: string }) {
  const [s, setS] = useState(value === null ? '' : String(value));
  useEffect(() => {
    setS((cur) => (numOrNull(cur) === value ? cur : value === null ? '' : String(value)));
  }, [value]);
  return (
    <input
      type="number"
      inputMode="decimal"
      min={0}
      step={step}
      aria-label={label}
      placeholder={placeholder}
      className={`${box} w-20 ${value !== null ? on : ''}`}
      value={s}
      onChange={(e) => {
        setS(e.target.value);
        onChange(numOrNull(e.target.value));
      }}
    />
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
