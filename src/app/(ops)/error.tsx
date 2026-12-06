'use client';

import { useCallback, useEffect, useState } from 'react';
import { DbWait } from '@/components/DbWait';

/**
 * Error screen for every app page (Puja 06-12-2026). In production Next.js hides server error text, so the screen
 * asks /api/health?db=1: database restarting = "Database restarting" + automatic retry when it is back; anything
 * else = a plain "Something went wrong" with Try again (the error reference is shown for the administrator).
 */
export default function OpsError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const [db, setDb] = useState<'checking' | 'ok' | 'down'>('checking');
  useEffect(() => {
    let alive = true;
    fetch('/api/health?db=1', { cache: 'no-store' })
      .then((r) => r.json() as Promise<{ db?: string }>)
      .then((j) => alive && setDb(j.db === 'ok' ? 'ok' : 'down'))
      .catch(() => alive && setDb('down'));
    return () => {
      alive = false;
    };
  }, [error]);
  const ready = useCallback(() => reset(), [reset]);

  const box: React.CSSProperties = { maxWidth: 560, margin: '48px auto', padding: 20, borderRadius: 12, border: '1px solid #e2e8f0', background: '#fff', fontSize: 14, lineHeight: 1.5 };
  if (db === 'down') {
    return (
      <div style={{ ...box, borderColor: '#fcd34d', background: '#fffbeb' }} role="alert">
        <b>Database restarting</b>
        <p style={{ margin: '6px 0' }}>The database server is restarting or busy. It usually recovers by itself within 1–2 minutes. This page reloads by itself when it is back – nothing you entered is lost on the server.</p>
        <p className="small muted" style={{ margin: 0 }}>
          <DbWait onReady={ready} />
        </p>
      </div>
    );
  }
  return (
    <div style={box} role="alert">
      <b>Something went wrong on this page</b>
      <p style={{ margin: '6px 0' }}>{db === 'checking' ? 'Checking…' : 'Please try again. If it keeps happening, tell the administrator.'}</p>
      {error.digest && <p className="small muted" style={{ margin: '0 0 8px' }}>Reference: {error.digest}</p>}
      <button type="button" onClick={() => reset()} style={{ padding: '6px 14px', borderRadius: 8, border: '1px solid #cbd5e1', background: '#f8fafc', cursor: 'pointer' }}>
        Try again
      </button>
    </div>
  );
}
