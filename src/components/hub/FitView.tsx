'use client';

import { useEffect, useState } from 'react';

/**
 * Fit to window (Puja 06-12-2026): "view should be fit to size of the window with user option to expand view then
 * scrolling comes; font to reduce to fit window". By default every wide table in the right panel is scaled down
 * (CSS zoom, never below MIN) so it fits the panel width without a sideways scrollbar. "Expand view" shows it at full
 * size with scrolling. The choice is kept per user in the browser.
 */
const KEY = 'cb_view_mode';
const MIN = 0.6;

function fitAll(on: boolean) {
  const main = document.getElementById('cb-main');
  if (!main) return;
  main.querySelectorAll<HTMLElement>('table').forEach((t) => {
    t.style.removeProperty('zoom');
    if (!on) return;
    const box = (t.closest('.overflow-x-auto, .overflow-auto, [style*="overflow"]') as HTMLElement | null) ?? main;
    const avail = box.clientWidth;
    const need = t.scrollWidth;
    if (avail > 0 && need > avail + 2) t.style.setProperty('zoom', String(Math.max(MIN, Math.floor((avail / need) * 100) / 100)));
  });
}

export function FitView({ pathname }: { pathname: string }) {
  const [mode, setMode] = useState<'fit' | 'expand'>('fit');
  useEffect(() => {
    try {
      if (localStorage.getItem(KEY) === 'expand') setMode('expand');
    } catch {}
  }, []);
  useEffect(() => {
    const on = mode === 'fit';
    document.documentElement.dataset.cbView = mode;
    let raf = 0;
    const run = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => fitAll(on));
    };
    run();
    const t = setTimeout(run, 400);
    window.addEventListener('resize', run);
    // Tables that load later (client pages): refit when the panel's content changes (not on our own style changes).
    const main = document.getElementById('cb-main');
    const mo = main ? new MutationObserver(run) : null;
    if (main && mo) mo.observe(main, { childList: true, subtree: true });
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(t);
      window.removeEventListener('resize', run);
      mo?.disconnect();
    };
  }, [mode, pathname]);
  const toggle = () => {
    const next = mode === 'fit' ? 'expand' : 'fit';
    setMode(next);
    try {
      localStorage.setItem(KEY, next);
    } catch {}
  };
  return (
    <button type="button" className="cb-hbtn" onClick={toggle} title={mode === 'fit' ? 'Show tables at full size (scroll sideways)' : 'Shrink wide tables to fit the window'}>
      {mode === 'fit' ? '⤢ Expand view' : '⤡ Fit to window'}
    </button>
  );
}
