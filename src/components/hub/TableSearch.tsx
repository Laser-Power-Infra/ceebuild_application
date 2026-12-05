'use client';

import { useEffect } from 'react';

/**
 * Search on every list, for every user (user 05-12-2026: "search option for all users on all possible lists").
 * Pure DOM on the rendered page, like TableSort: every table in the page content with 5+ rows gets a search box
 * above it, and so does every card list marked `data-searchlist` (its direct children are the items). Several
 * words = all must appear (any column); "n of m" shows what is left. Works with the date filter (a row is shown
 * only when both let it through: data-hs search, data-hd date). Skipped: the server-paged DataTable (own search,
 * `data-no-autosearch`), anything inside `data-no-autosearch`, print.
 */
const MIN_ROWS = 5;
const MIN_ITEMS = 4;

const tableRows = (t: HTMLTableElement) =>
  [...t.tBodies].flatMap((b) => [...b.rows]).filter((r) => !(r.cells.length === 1 && r.cells[0].colSpan > 1));

/** Show / hide a row from both filters. */
export function applyRowVisibility(el: HTMLElement) {
  el.style.display = el.dataset.hs === '1' || el.dataset.hd === '1' ? 'none' : '';
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ');

function makeBar(anchor: HTMLElement, items: () => HTMLElement[], what: string) {
  const bar = document.createElement('div');
  bar.className = 'cb-tsearch print:hidden';
  bar.innerHTML = `<input type="search" placeholder="Search ${what}…" aria-label="Search ${what}"> <span data-k="count"></span>`;
  anchor.parentElement?.insertBefore(bar, anchor);
  const input = bar.querySelector('input')!;
  const count = bar.querySelector<HTMLElement>('[data-k=count]')!;
  const apply = () => {
    const words = norm(input.value).split(' ').filter(Boolean);
    const all = items();
    let shown = 0;
    for (const el of all) {
      const ok = !words.length || words.every((w) => norm(el.innerText || el.textContent || '').includes(w));
      el.dataset.hs = ok ? '' : '1';
      applyRowVisibility(el);
      if (ok) shown++;
    }
    count.textContent = words.length ? `${shown} of ${all.length}` : '';
  };
  input.addEventListener('input', apply);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      input.value = '';
      apply();
    }
  });
  return { input, apply };
}

type Bound = { input: HTMLInputElement; apply: () => void };

export function TableSearch() {
  useEffect(() => {
    const bound = new Map<HTMLElement, Bound>();
    const scan = () => {
      const main = document.getElementById('cb-main');
      if (!main) return;
      main.querySelectorAll<HTMLTableElement>('table').forEach((t) => {
        if (bound.has(t) || t.closest('[data-no-autosearch]') || t.closest('.cb-tsearch')) return;
        if (tableRows(t).length < MIN_ROWS) return;
        // The bar goes above the table's scroll box (hub .tw, Tailwind overflow wrappers), else above the table.
        const p = t.parentElement;
        const anchor = (t.closest('.tw') as HTMLElement | null) ?? (p && p !== main && p.children.length === 1 && /overflow/.test(p.className) ? p : t);
        bound.set(t, makeBar(anchor, () => tableRows(t), 'this list'));
      });
      main.querySelectorAll<HTMLElement>('[data-searchlist]').forEach((l) => {
        if (bound.has(l) || l.closest('[data-no-autosearch]')) return;
        if (l.children.length < MIN_ITEMS) return;
        bound.set(l, makeBar(l, () => [...l.children] as HTMLElement[], l.dataset.searchlist || 'this list'));
      });
      // Rows added later (expand, tabs) follow the current search.
      for (const [el, b] of bound) {
        if (!el.isConnected) bound.delete(el);
        else if (b.input.value) b.apply();
      }
    };
    scan();
    const main = document.getElementById('cb-main');
    let t: ReturnType<typeof setTimeout> | null = null;
    const mo = main
      ? new MutationObserver((muts) => {
          // Our own show / hide changes styles only (attributes are not observed); debounce real content changes.
          if (muts.every((m) => [...m.addedNodes].every((n) => n instanceof HTMLElement && n.classList.contains('cb-tsearch')))) return;
          if (t) clearTimeout(t);
          t = setTimeout(scan, 150);
        })
      : null;
    if (main && mo) mo.observe(main, { childList: true, subtree: true });
    return () => {
      mo?.disconnect();
      if (t) clearTimeout(t);
    };
  }, []);
  return null;
}
