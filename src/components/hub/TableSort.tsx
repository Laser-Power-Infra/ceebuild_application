'use client';

import { useEffect } from 'react';
import { applyRowVisibility } from './TableSearch';

/**
 * Sort and date filter on every page (user 04-12-2026), for every screen table (`.cb .tw table`, the hub Tbl):
 * - click a column header to sort its rows (numbers as numbers, dates as dates, else text); click again to reverse;
 * - a table with a date column gets a From / To bar above it that hides rows outside the range.
 * Pure DOM on server-rendered tables; empty-state rows are left alone.
 */
const num = (s: string) => {
  const t = s.replace(/[₹,\s]|Rs\.?|kg|MT|mm|pcs/gi, '');
  return /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : null;
};
const MON: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const date = (s: string): number | null => {
  const t = s.trim();
  let m = t.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return Date.UTC(+m[1], +m[2] - 1, +m[3]);
  m = t.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/);
  if (m) return Date.UTC(+m[3], +m[2] - 1, +m[1]);
  m = t.match(/^(\d{1,2})[ -]([A-Za-z]{3})[a-z]*[ -,]*(\d{4})?/);
  if (m && MON[m[2].toLowerCase()]) return Date.UTC(m[3] ? +m[3] : new Date().getFullYear(), MON[m[2].toLowerCase()] - 1, +m[1]);
  return null;
};
const dataRows = (table: HTMLTableElement) => [...(table.tBodies[0]?.rows ?? [])].filter((r) => r.cells.length > 1);

/** Index of the first column where most cells are dates, or -1. */
function dateColumn(table: HTMLTableElement): number {
  const rows = dataRows(table);
  if (rows.length < 2) return -1;
  const cols = table.tHead?.rows[0]?.cells.length ?? 0;
  for (let c = 0; c < cols; c++) {
    const vals = rows.map((r) => (r.cells[c]?.innerText ?? '').trim()).filter(Boolean);
    if (vals.length >= 2 && vals.filter((v) => date(v) !== null).length / vals.length >= 0.6) return c;
  }
  return -1;
}

function addDateFilter(wrap: HTMLElement) {
  const table = wrap.querySelector('table');
  if (!table || wrap.dataset.df) return;
  wrap.dataset.df = '1';
  const col = dateColumn(table);
  if (col < 0) return;
  const label = (table.tHead?.rows[0]?.cells[col]?.innerText ?? 'Date').replace(/ [▲▼]$/, '');
  const bar = document.createElement('div');
  bar.className = 'cb-datefilter';
  bar.innerHTML = `<span>${label}:</span> <label>From <input type="date" data-k="from"></label> <label>To <input type="date" data-k="to"></label> <button type="button" data-k="clear">Clear</button> <span data-k="count"></span>`;
  wrap.parentElement?.insertBefore(bar, wrap);
  const from = bar.querySelector<HTMLInputElement>('[data-k=from]')!;
  const to = bar.querySelector<HTMLInputElement>('[data-k=to]')!;
  const count = bar.querySelector<HTMLElement>('[data-k=count]')!;
  const apply = () => {
    const f = from.value ? date(from.value) : null;
    const t = to.value ? date(to.value) : null;
    let shown = 0;
    const rows = dataRows(table);
    for (const r of rows) {
      const d = date((r.cells[col]?.innerText ?? '').trim());
      const ok = (f === null || (d !== null && d >= f)) && (t === null || (d !== null && d <= t));
      // Shown only when the list search lets it through too (TableSearch, data-hs).
      r.dataset.hd = ok ? '' : '1';
      applyRowVisibility(r);
      if (ok) shown++;
    }
    count.textContent = f !== null || t !== null ? `${shown} of ${rows.length}` : '';
  };
  from.addEventListener('change', apply);
  to.addEventListener('change', apply);
  bar.querySelector('[data-k=clear]')!.addEventListener('click', () => {
    from.value = '';
    to.value = '';
    apply();
  });
}

export function TableSort() {
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const th = (e.target as HTMLElement | null)?.closest('.cb .tw th') as HTMLTableCellElement | null;
      if (!th || (e.target as HTMLElement).closest('a,button,input,select')) return;
      const table = th.closest('table');
      const body = table?.tBodies[0];
      if (!table || !body) return;
      const rows = dataRows(table);
      if (rows.length < 2) return;
      const col = th.cellIndex;
      const dir = th.dataset.sort === 'asc' ? 'desc' : 'asc';
      table.querySelectorAll('th[data-sort]').forEach((h) => {
        delete (h as HTMLElement).dataset.sort;
        h.textContent = (h.textContent ?? '').replace(/ [▲▼]$/, '');
      });
      th.dataset.sort = dir;
      th.textContent = `${th.textContent ?? ''} ${dir === 'asc' ? '▲' : '▼'}`;
      const key = (r: HTMLTableRowElement) => (r.cells[col]?.innerText ?? '').trim();
      rows.sort((a, b) => {
        const x = key(a);
        const y = key(b);
        const nx = num(x) ?? date(x);
        const ny = num(y) ?? date(y);
        const c = nx !== null && ny !== null ? nx - ny : x.localeCompare(y, undefined, { numeric: true, sensitivity: 'base' });
        return dir === 'asc' ? c : -c;
      });
      for (const r of rows) body.appendChild(r);
    };
    document.addEventListener('click', onClick);
    // Date filter bars: on load and whenever the page content changes (navigation, tabs).
    const scan = () => document.querySelectorAll<HTMLElement>('.cb .tw').forEach(addDateFilter);
    scan();
    const main = document.getElementById('cb-main');
    const mo = main ? new MutationObserver(() => scan()) : null;
    if (main && mo) mo.observe(main, { childList: true, subtree: true });
    return () => {
      document.removeEventListener('click', onClick);
      mo?.disconnect();
    };
  }, []);
  return null;
}
