'use client';

/**
 * Thin bar at the top while the next page loads (smooth UI of 09-12-2026, brought to main 23-12-2026 after "I click a
 * tab – Factory, Admin – and the page does not change"): starts on a click on a link to another page of the app and
 * finishes when the address has changed (path or ?tab=…). No data, no routing change – only feedback that the click
 * worked while the server builds the page.
 */
import { useEffect, useRef, useState } from 'react';

export function NavProgress() {
  const [state, setState] = useState<'idle' | 'busy' | 'done'>('idle');
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const poll = useRef<ReturnType<typeof setInterval> | null>(null);
  const clear = () => {
    timers.current.forEach(clearTimeout);
    timers.current = [];
    if (poll.current) clearInterval(poll.current);
    poll.current = null;
  };

  useEffect(() => {
    const finish = () => {
      clear();
      setState('done');
      timers.current.push(setTimeout(() => setState('idle'), 350));
    };
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.('a');
      if (!a || !a.href || a.target === '_blank' || a.hasAttribute('download')) return;
      const to = new URL(a.href, window.location.href);
      if (to.origin !== window.location.origin || to.pathname.startsWith('/api/')) return;
      if (to.pathname === window.location.pathname && to.search === window.location.search) return; // same page / #anchor
      clear();
      setState('busy');
      const from = window.location.pathname + window.location.search;
      // Address changed = the new page is on screen (Next.js swaps the URL when it renders it).
      poll.current = setInterval(() => {
        if (window.location.pathname + window.location.search !== from) finish();
      }, 100);
      // Never stays on screen for ever (a page that failed shows its own error screen).
      timers.current.push(setTimeout(() => { clear(); setState('idle'); }, 60000));
    };
    document.addEventListener('click', onClick, true);
    return () => { document.removeEventListener('click', onClick, true); clear(); };
  }, []);

  return <div className={`cb-navprog ${state}`} aria-hidden="true" />;
}
