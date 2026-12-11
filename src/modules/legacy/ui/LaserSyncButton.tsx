'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { syncLaserPurchaseSheetAction } from '@/app/actions/laserPurchaseSync';

/** "Sync now" (Admin) on Sales › Project purchase history (Laser) – rule 245: reads the Google Sheet now. */
export function LaserSyncButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const run = async () => {
    setBusy(true);
    setMsg(null);
    const r = await syncLaserPurchaseSheetAction();
    setBusy(false);
    if (!r.success) return setMsg({ ok: false, text: r.error });
    setMsg({ ok: r.data.status === 'OK', text: r.data.text || r.data.status });
    router.refresh();
  };
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <button type="button" onClick={() => void run()} disabled={busy} className="rounded border border-blue-700 bg-blue-600 px-3 py-1 text-xs font-semibold text-white disabled:opacity-50">
        {busy ? 'Syncing…' : 'Sync now'}
      </button>
      {msg && <span className={`text-xs ${msg.ok ? 'text-emerald-700' : 'text-rose-700'}`}>{msg.text}</span>}
    </span>
  );
}
