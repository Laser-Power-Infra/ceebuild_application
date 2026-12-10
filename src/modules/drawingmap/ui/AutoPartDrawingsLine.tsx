'use client';

import { useEffect, useState } from 'react';
import { autoPartDrawingsStatusAction } from '@/app/actions/autoPartDrawings';

const TONE: Record<string, string> = {
  slate: 'border-slate-200 bg-slate-50 text-slate-600',
  green: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  amber: 'border-amber-200 bg-amber-50 text-amber-900',
  red: 'border-rose-200 bg-rose-50 text-rose-700',
};

/**
 * Backlog 1.9 (Puja 08/09-12-2026): one status line of the automatic part drawings on the order's Drawings & mapping
 * tab – "Auto part drawings: last run <date> · generated N · cannot generate M (reasons)". Nothing shown while loading
 * or when the call fails (the tab itself never waits for it).
 */
export function AutoPartDrawingsLine({ orderId, refreshKey }: { orderId: number; refreshKey?: unknown }) {
  const [s, setS] = useState<{ text: string; tone: string } | null>(null);
  useEffect(() => {
    let live = true;
    autoPartDrawingsStatusAction(orderId)
      .then((r) => {
        if (live && r.success) setS(r.data);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [orderId, refreshKey]);
  if (!s) return null;
  return (
    <p className={`rounded-lg border px-3 py-1.5 text-xs ${TONE[s.tone] ?? TONE.slate}`} title="Part drawings are made by themselves once the order's RM is indented / ordered / received / allocated or the BOM is confirmed (and daily), with the same rules as the manual button: never a second drawing for a mark, data missing = cannot generate, assembly drawing approval first.">
      {s.text}
    </p>
  );
}
