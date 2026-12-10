'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { ActionResult } from '@/lib/actionResult';
import { isFresh } from '@/lib/ui/initial';

/** Loads with a server action; reload() after a change. */
export function useLoad<T>(load: () => Promise<ActionResult<T>>, deps: unknown[], initial?: ActionResult<T>) {
  const [data, setData] = useState<T | null>(initial?.success ? initial.data : null);
  const [error, setError] = useState(initial && !initial.success ? initial.error : '');
  const fromServer = useRef(isFresh(initial));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const reload = useCallback(async () => {
    const r = await load();
    if (r.success) {
      setData(r.data);
      setError('');
    } else setError(r.error);
  }, deps);
  useEffect(() => {
    // First data read by the server page: nothing to fetch until the deps change.
    if (fromServer.current) {
      fromServer.current = false;
      return;
    }
    void reload();
  }, [reload]);
  return { data, error, setError, reload };
}

/** Runs a write action; returns the error text ('' on success). */
export async function run<T>(p: Promise<ActionResult<T>>, onOk?: (d: T) => void | Promise<void>): Promise<string> {
  const r = await p;
  if (!r.success) return r.error;
  await onOk?.(r.data);
  return '';
}

export function Card({ title, right, children }: { title: string; right?: ReactNode; children: ReactNode }) {
  return (
    <section className="rounded-xl border border-slate-200 bg-white">
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-4 py-2">
        <h3 className="text-sm font-semibold text-slate-800">{title}</h3>
        <div className="ml-auto flex flex-wrap items-center gap-2">{right}</div>
      </div>
      <div className="p-4">{children}</div>
    </section>
  );
}

const TONES: Record<string, string> = {
  red: 'bg-rose-100 text-rose-800',
  amber: 'bg-amber-100 text-amber-800',
  green: 'bg-emerald-100 text-emerald-800',
  blue: 'bg-blue-100 text-blue-800',
  grey: 'bg-slate-100 text-slate-600',
};
export function Badge({ tone = 'grey', children }: { tone?: string; children: ReactNode }) {
  return <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${TONES[tone] ?? TONES.grey}`}>{children}</span>;
}

export const rs = (n: number | null | undefined) => (n === null || n === undefined ? '–' : `Rs ${Math.round(n).toLocaleString('en-IN')}`);
export const dmy = (d: string | null | undefined) => (d && /^\d{4}-\d{2}-\d{2}/.test(d) ? `${d.slice(8, 10)}-${d.slice(5, 7)}-${d.slice(0, 4)}` : '–');
export const kg = (n: number | null | undefined) => (n === null || n === undefined ? '–' : `${Math.round(n).toLocaleString('en-IN')} kg`);

export function downloadPdf(base64: string, name: string) {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

export const th = 'px-3 py-2 text-left text-xs font-bold text-slate-500';
export const td = 'px-3 py-2 align-top text-sm';
export const inputCls = 'rounded-md border border-slate-300 px-2 py-1 text-xs';
