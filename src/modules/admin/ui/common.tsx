'use client';

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { fieldCls, labelCls } from '@/components/Modal';

type Res<T> = { success: true; data: T } | { success: false; error: string };

/** Load data from a read action; `run` performs a write and reloads. */
export function useAdminData<T>(load: () => Promise<Res<T>>) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const reload = useCallback(async () => {
    const r = await load();
    if (r.success) {
      setData(r.data);
    } else setError(r.error);
  }, [load]);
  useEffect(() => {
    void reload();
  }, [reload]);
  const run = useCallback(
    async <R,>(p: Promise<Res<R>>, ok?: string): Promise<R | null> => {
      setBusy(true);
      try {
        const r = await p;
        if (!r.success) {
          setError(r.error);
          return null;
        }
        setError(ok ? '' : '');
        await reload();
        return r.data;
      } finally {
        setBusy(false);
      }
    },
    [reload],
  );
  return { data, error, setError, busy, run, reload };
}

export function PageHead({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div>
      <div className="mb-1 text-xs">
        <Link href="/admin" className="font-semibold text-blue-600 hover:underline">
          ← Admin panel
        </Link>
      </div>
      <h1 className="text-xl font-semibold text-slate-900">{title}</h1>
      {children && <p className="mt-1 text-xs text-slate-500">{children}</p>}
    </div>
  );
}

export function Field({ label, children, className = '' }: { label: string; children: ReactNode; className?: string }) {
  return (
    <label className={`block ${className}`}>
      <span className={labelCls}>{label}</span>
      {children}
    </label>
  );
}

export function TextIn({ value, onChange, type = 'text', placeholder, ...rest }: { value: string; onChange: (v: string) => void; type?: string; placeholder?: string; autoComplete?: string }) {
  return <input className={fieldCls} type={type} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} {...rest} />;
}

export function Btn({ children, onClick, tone = 'blue', disabled, small }: { children: ReactNode; onClick: () => void; tone?: 'blue' | 'slate' | 'red' | 'green'; disabled?: boolean; small?: boolean }) {
  const t = { blue: 'bg-blue-600 text-white hover:bg-blue-700', slate: 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50', red: 'bg-rose-600 text-white hover:bg-rose-700', green: 'bg-emerald-600 text-white hover:bg-emerald-700' }[tone];
  return (
    <button type="button" disabled={disabled} onClick={onClick} className={`${small ? 'px-2 py-1 text-[11px]' : 'px-3 py-2 text-xs'} rounded-lg font-semibold disabled:opacity-50 ${t}`}>
      {children}
    </button>
  );
}

export const fmtRs = (n: number | null | undefined) => (n === null || n === undefined ? '–' : `Rs ${Math.round(n).toLocaleString('en-IN')}`);
export const fmtDT = (s: string | null | undefined) => (s ? new Date(s).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '–');
