'use client';

import { useEffect } from 'react';
import { applyRowVisibility } from './TableSearch';
import { cellDate, choiceValues, columnKind, compareCells, inRange, rowPasses, viewKey } from '@/lib/ui/tableTools';

/**
 * Sort / filter / view on every list (user 04-12-2026 sort + date filter; Puja 05-12-2026 "every segment to have sort
 * view filters as and where applicable"). Pure DOM on the rendered tables of the page content (#cb-main):
 * - click a column header to sort (numbers, dates, text; blanks last); click again to reverse;
 * - a tools bar above a list of 5+ rows, only with what applies to it: From / To on its date column, a drop-down per
 *   column with a few repeating values (status, section, party…), and "Columns" to hide / show columns (kept per page);
 * - works with the search box (TableSearch): a row shows only when search, date and column filters all let it through.
 * Skipped: tables with their own tools (`data-no-autosearch`: TemplateTable, server DataTable, dockets grid), grouped
 * tables (row / column spans – sort and column hiding would break them), print.
 */
const MIN_ROWS = 5;
/** Rows this file moved while sorting – their remove / add mutations are ours, not new content. */
const moved = new WeakSet<Node>();

const dataRows = (table: HTMLTableElement) =>
  [...table.tBodies].flatMap((b) => [...b.rows]).filter((r) => r.cells.length > 1);
const headRow = (table: HTMLTableElement) => table.tHead?.rows[table.tHead.rows.length - 1] ?? null;
const text = (el: Element | undefined | null) => ((el as HTMLElement | null)?.innerText ?? el?.textContent ?? '').trim();
const skipped = (t: HTMLTableElement) => !!t.closest('[data-no-autosearch]') || !!t.closest('[data-no-tabletools]');
/** Row / column spans in the body (grouped table): no sorting, no column hiding. */
const grouped = (t: HTMLTableElement) => !!t.querySelector('tbody td[rowspan]:not([rowspan="1"]), tbody th[rowspan]:not([rowspan="1"])');
const spannedHead = (t: HTMLTableElement) => !!t.tHead?.querySelector('th[colspan]:not([colspan="1"])') || (t.tHead?.rows.length ?? 0) > 1;

function sortBy(th: HTMLTableCellElement) {
  const table = th.closest('table');
  if (!table || skipped(table) || grouped(table)) return;
  const rows = dataRows(table);
  if (rows.length < 2) return;
  const col = th.cellIndex;
  const dir = th.dataset.sort === 'asc' ? 'desc' : 'asc';
  table.querySelectorAll<HTMLElement>('th[data-sort]').forEach((h) => delete h.dataset.sort);
  th.dataset.sort = dir; // arrow drawn by CSS (th[data-sort]::after), the header's own content is left alone
  const key = new Map(rows.map((r) => [r, text(r.cells[col])]));
  // Rows are re-ordered inside their own tbody only (React keeps working on the same parent).
  for (const body of table.tBodies) {
    const mine = rows.filter((r) => r.parentElement === body);
    mine.sort((a, b) => (dir === 'asc' ? 1 : -1) * compareCells(key.get(a)!, key.get(b)!));
    for (const r of mine) {
      moved.add(r);
      body.appendChild(r);
    }
  }
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', txt = '') {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (txt) e.textContent = txt;
  return e;
}

function addTools(table: HTMLTableElement, main: HTMLElement) {
  if (table.dataset.tt || skipped(table)) return;
  const rows = dataRows(table);
  const head = headRow(table);
  if (rows.length < MIN_ROWS || !head) return;
  table.dataset.tt = '1';
  const heads = [...head.cells].map((c) => text(c).replace(/\s+/g, ' '));
  const plainHead = !spannedHead(table) && !grouped(table);
  const kinds = heads.map((_, i) => columnKind(rows.map((r) => text(r.cells[i]))));
  const dateCol = kinds.indexOf('date');
  const choiceCols = plainHead ? kinds.map((k, i) => (k === 'choice' && heads[i] ? i : -1)).filter((i) => i >= 0).slice(0, 6) : [];
  const canHide = plainHead && heads.length >= 5;
  if (dateCol < 0 && !choiceCols.length && !canHide) return;

  const bar = el('div', 'cb-ttools print:hidden');
  const filters: Record<number, string> = {};
  let from: number | null = null;
  let to: number | null = null;
  const count = el('span', 'cb-tt-count');
  const apply = () => {
    const all = dataRows(table);
    let shown = 0;
    for (const r of all) {
      const cells = [...r.cells].map((c) => text(c));
      const ok = rowPasses(cells, filters) && (dateCol < 0 || inRange(cellDate(cells[dateCol] ?? ''), from, to));
      r.dataset.hd = ok ? '' : '1';
      applyRowVisibility(r);
      if (ok) shown++;
    }
    const on = from !== null || to !== null || Object.values(filters).some(Boolean);
    count.textContent = on ? `${shown} of ${all.length}` : '';
    clear.hidden = !on;
  };

  if (dateCol >= 0) {
    const lab = el('span', 'cb-tt-lab', `${heads[dateCol] || 'Date'}:`);
    const f = el('input');
    const t = el('input');
    f.type = t.type = 'date';
    f.title = 'From';
    t.title = 'To';
    f.addEventListener('change', () => ((from = f.value ? cellDate(f.value) : null), apply()));
    t.addEventListener('change', () => ((to = t.value ? cellDate(t.value) : null), apply()));
    bar.append(lab, f, el('span', 'cb-tt-lab', 'to'), t);
    bar.dataset.hasDate = '1';
  }
  for (const i of choiceCols) {
    const s = el('select');
    s.setAttribute('aria-label', `Filter ${heads[i]}`);
    s.append(new Option(`${heads[i]}: all`, ''));
    for (const v of choiceValues(rows.map((r) => text(r.cells[i])))) s.append(new Option(v, v));
    s.addEventListener('change', () => ((filters[i] = s.value), s.classList.toggle('on', !!s.value), apply()));
    bar.append(s);
  }
  const clear = el('button', 'cb-tt-clear', 'Clear filters');
  clear.type = 'button';
  clear.hidden = true;
  clear.addEventListener('click', () => {
    bar.querySelectorAll('input').forEach((i) => (i.value = ''));
    bar.querySelectorAll('select').forEach((s) => ((s.value = ''), s.classList.remove('on')));
    from = to = null;
    for (const k of Object.keys(filters)) delete filters[+k];
    apply();
  });
  bar.append(clear, count);

  if (canHide) {
    const key = viewKey(location.pathname, heads);
    let hidden = new Set<number>();
    try {
      hidden = new Set((JSON.parse(localStorage.getItem(key) ?? '[]') as number[]).filter((i) => i < heads.length));
    } catch {}
    const paint = () => {
      for (const r of [...(table.tHead?.rows ?? []), ...dataRows(table)])
        [...r.cells].forEach((c, i) => (c.style.display = hidden.has(i) ? 'none' : ''));
    };
    const box = el('details', 'cb-tt-cols');
    const sum = el('summary', '', 'Columns');
    const list = el('div', 'cb-tt-menu');
    heads.forEach((h, i) => {
      const l = el('label');
      const cb = el('input');
      cb.type = 'checkbox';
      cb.checked = !hidden.has(i);
      cb.addEventListener('change', () => {
        if (cb.checked) hidden.delete(i);
        else hidden.add(i);
        try {
          localStorage.setItem(key, JSON.stringify([...hidden]));
        } catch {}
        sum.textContent = hidden.size ? `Columns (${hidden.size} hidden)` : 'Columns';
        paint();
      });
      l.append(cb, ` ${h || `(column ${i + 1})`}`);
      list.append(l);
    });
    box.append(sum, list);
    bar.append(box);
    if (hidden.size) {
      sum.textContent = `Columns (${hidden.size} hidden)`;
      paint();
    }
    (table as HTMLTableElement & { _ttPaint?: () => void })._ttPaint = paint;
  }

  const p = table.parentElement;
  const anchor = (table.closest('.tw') as HTMLElement | null) ?? (p && p !== main && p.children.length === 1 && /overflow/.test(p.className) ? p : table);
  anchor.parentElement?.insertBefore(bar, anchor);
  (table as HTMLTableElement & { _ttApply?: () => void })._ttApply = apply;
}

export function TableSort() {
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      const th = target?.closest('#cb-main thead th') as HTMLTableCellElement | null;
      if (!th || target!.closest('a,button,input,select,label,summary')) return;
      sortBy(th);
    };
    document.addEventListener('click', onClick);
    const main = document.getElementById('cb-main');
    const scan = () => {
      if (!main) return;
      main.querySelectorAll<HTMLTableElement>('table').forEach((t) => {
        if (!t.dataset.tt) addTools(t, main);
        else {
          // Rows re-rendered (refresh, expand): keep the filters and hidden columns.
          const x = t as HTMLTableElement & { _ttApply?: () => void; _ttPaint?: () => void };
          x._ttPaint?.();
          x._ttApply?.();
        }
      });
    };
    scan();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const mo = main
      ? new MutationObserver((muts) => {
          // Own changes: sorting moves rows (same rows removed + added), bars are added – ignore those.
          const own = muts.every(
            (m) =>
              [...m.addedNodes].every((n) => moved.has(n) || (n instanceof HTMLElement && (n.classList.contains('cb-ttools') || n.classList.contains('cb-tsearch')))) &&
              [...m.removedNodes].every((n) => moved.has(n) && n.isConnected),
          );
          if (own) return;
          if (timer) clearTimeout(timer);
          timer = setTimeout(scan, 200);
        })
      : null;
    if (main && mo) mo.observe(main, { childList: true, subtree: true });
    return () => {
      document.removeEventListener('click', onClick);
      mo?.disconnect();
      if (timer) clearTimeout(timer);
    };
  }, []);
  return null;
}
