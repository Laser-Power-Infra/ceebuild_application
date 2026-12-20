'use client';

import { useEffect } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import { planTableTabs } from '@/lib/ui/tableTabs';

// Rule 279 (Puja 20-12-2026): "kisi bhi page pr do table ni chahie mjhe, agr do table h to unko tab pr dalo". Every
// page of the app: when its content holds two or more table blocks, they become tabs (one table shown at a time).
// Tiles, forms and text outside the tables stay as they are. A block or page can opt out with data-no-autotab.

const BAR = 'data-autotab-bar';
const HIDDEN = 'data-autotab-hidden';

function undo(main: HTMLElement) {
  main.querySelectorAll(`[${BAR}]`).forEach((b) => b.remove());
  main.querySelectorAll<HTMLElement>(`[${HIDDEN}]`).forEach((e) => {
    e.style.display = e.getAttribute(HIDDEN) ?? '';
    e.removeAttribute(HIDDEN);
  });
}

function labelOf(group: HTMLElement[], i: number): string {
  for (const el of group) {
    const h = el.matches('h1,h2,h3,h4,h5,summary,legend') ? el : el.querySelector('h1,h2,h3,h4,h5,summary,legend,caption');
    const t = h?.textContent?.replace(/\s+/g, ' ').trim();
    if (t) return t.length > 48 ? `${t.slice(0, 46)}…` : t;
  }
  return `Table ${i + 1}`;
}

function apply(main: HTMLElement, path: string, last: { sig: string }) {
  const tables = [...main.querySelectorAll('table')].filter((t) => !t.closest('[data-no-autotab],[role="dialog"],[aria-modal="true"]') && !t.parentElement?.closest('table'));
  const plan = planTableTabs(tables);
  const sig = plan ? `${plan.groups.length}:${plan.groups.map((g) => g.length).join(',')}:${tables.length}` : 'none';
  if (sig === last.sig) return;
  undo(main);
  last.sig = sig;
  if (!plan) return;
  const labels = plan.groups.map((g, i) => labelOf(g as HTMLElement[], i));
  const key = `cb-autotab:${path}`;
  let active = 0;
  try {
    const saved = sessionStorage.getItem(key);
    const i = saved ? labels.indexOf(saved) : -1;
    if (i >= 0) active = i;
  } catch {
    /* storage off */
  }
  const bar = document.createElement('div');
  bar.setAttribute(BAR, '1');
  bar.className = 'mb-3 flex flex-wrap gap-1 border-b border-slate-200';
  const show = (k: number) => {
    plan.groups.forEach((g, i) =>
      (g as HTMLElement[]).forEach((el) => {
        if (i === k) {
          if (el.hasAttribute(HIDDEN)) {
            el.style.display = el.getAttribute(HIDDEN) ?? '';
            el.removeAttribute(HIDDEN);
          }
        } else if (!el.hasAttribute(HIDDEN)) {
          el.setAttribute(HIDDEN, el.style.display);
          el.style.display = 'none';
        }
      }),
    );
    [...bar.children].forEach((b, i) => {
      (b as HTMLElement).className = `-mb-px rounded-t px-3 py-1.5 text-sm ${i === k ? 'border border-b-white border-slate-200 bg-white font-semibold text-slate-900' : 'text-slate-600 hover:text-slate-900'}`;
    });
    try {
      sessionStorage.setItem(key, labels[k]);
    } catch {
      /* storage off */
    }
  };
  labels.forEach((l, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = l;
    b.onclick = () => show(i);
    bar.appendChild(b);
  });
  const first = plan.groups[0][0] as HTMLElement;
  first.parentElement?.insertBefore(bar, first);
  show(active);
}

export function AutoTableTabs() {
  const path = usePathname();
  const sp = useSearchParams();
  const full = `${path}?${sp?.toString() ?? ''}`;
  useEffect(() => {
    const main = document.querySelector('main') as HTMLElement | null;
    if (!main || main.closest('[data-no-autotab]')) return;
    const last = { sig: '' };
    let t: ReturnType<typeof setTimeout> | null = null;
    const run = () => {
      if (t) clearTimeout(t);
      t = setTimeout(() => apply(main, full, last), 250);
    };
    run();
    const mo = new MutationObserver((list) => {
      if (list.every((m) => (m.target as HTMLElement).closest?.(`[${BAR}]`))) return;
      run();
    });
    mo.observe(main, { childList: true, subtree: true });
    return () => {
      mo.disconnect();
      if (t) clearTimeout(t);
      undo(main);
    };
  }, [full]);
  return null;
}
