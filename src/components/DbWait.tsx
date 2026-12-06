'use client';

import { useEffect, useState } from 'react';

/**
 * "Database restarting" wait (Puja 06-12-2026): polls /api/health?db=1 every `everyMs` and calls `onReady`
 * once the database answers again. Shows the seconds to the next check.
 */
export function DbWait({ onReady, everyMs = 10_000 }: { onReady: () => void; everyMs?: number }) {
  const [left, setLeft] = useState(Math.round(everyMs / 1000));
  const [state, setState] = useState<'checking' | 'restarting' | 'error'>('checking');
  useEffect(() => {
    let alive = true;
    const check = async () => {
      setState('checking');
      try {
        const r = await fetch('/api/health?db=1', { cache: 'no-store' });
        const j = (await r.json()) as { db?: string };
        if (!alive) return;
        if (j.db === 'ok') return onReady();
        setState(j.db === 'error' ? 'error' : 'restarting');
      } catch {
        if (alive) setState('restarting');
      }
      setLeft(Math.round(everyMs / 1000));
    };
    void check();
    const poll = setInterval(check, everyMs);
    const tick = setInterval(() => setLeft((n) => Math.max(0, n - 1)), 1000);
    return () => {
      alive = false;
      clearInterval(poll);
      clearInterval(tick);
    };
  }, [everyMs, onReady]);
  return (
    <span>
      {state === 'checking' ? 'Checking the database…' : state === 'error' ? `The database answers with an error – tell the administrator. Next check in ${left} s.` : `Still restarting – next check in ${left} s.`}
    </span>
  );
}
