'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import type { VaFlag } from '@/lib/finance/profit';

/** Rs in Indian grouping, "–" when unknown (never a made-up 0). */
export const rs = (n: number | null | undefined) => (n === null || n === undefined ? '–' : Math.round(n).toLocaleString('en-IN'));
export const pct = (n: number | null | undefined) => (n === null || n === undefined ? '–' : `${n.toFixed(1)} %`);

export function FlagBadge({ flag }: { flag: VaFlag | null }) {
  if (!flag) return <span className="text-slate-400">–</span>;
  const cls = flag === 'RED' ? 'bg-rose-100 text-rose-800' : flag === 'AMBER' ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-800';
  const label = flag === 'RED' ? 'Below min VA' : flag === 'AMBER' ? 'Below quoted' : 'OK';
  return <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${cls}`}>{label}</span>;
}

export function Missing({ reports, extra }: { reports: string[]; extra?: string[] }) {
  if (!reports.length && !extra?.length) return null;
  return (
    <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
      {reports.length > 0 && <div>Tally {reports.join(', ')} not loaded – those figures show “–” (load them with scripts/tally_import.ts or the n8n daily sync).</div>}
      {extra?.map((e) => <div key={e}>{e}</div>)}
    </div>
  );
}

export function Money({ value, note, href }: { value: number | null; note?: string | null; href?: string | null }) {
  const body = (
    <span className="tabular-nums" title={note ?? undefined}>
      {rs(value)}
      {value === null && note ? <span className="ml-1 text-[10px] text-slate-500">{note}</span> : null}
    </span>
  );
  return href && value !== null ? <Link className="text-blue-700 underline" href={href}>{body}</Link> : body;
}

export function Table({ head, children }: { head: string[]; children: ReactNode }) {
  return (
    <div className="overflow-x-auto">
      <table className="min-w-full text-xs">
        <thead>
          <tr className="text-left text-slate-500">{head.map((h) => <th key={h} className="whitespace-nowrap px-2 py-1 font-semibold">{h}</th>)}</tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

export const FINANCE_TABS = [
  { href: '/finance', label: 'Profit' },
  { href: '/finance/review', label: 'Management review' },
  { href: '/finance/receivables', label: 'Receivables' },
  { href: '/finance/payables', label: 'Payables' },
  { href: '/finance/reconciliation', label: 'Reconciliation' },
  { href: '/finance/tally', label: 'Tally data' },
];

export function FinanceHeader({ title, sub, active }: { title: string; sub: string; active: string }) {
  return (
    <div className="flex flex-col gap-2">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-slate-900">{title}</h1>
        <p className="mt-0.5 text-[13px] text-slate-500">{sub}</p>
      </div>
      <nav className="flex gap-2 text-xs">
        {FINANCE_TABS.map((t) => (
          <Link key={t.href} href={t.href} className={`rounded-full border px-3 py-1 ${t.href === active ? 'border-blue-600 bg-blue-50 font-semibold text-blue-700' : 'border-slate-200 text-slate-600 hover:border-blue-300'}`}>
            {t.label}
          </Link>
        ))}
      </nav>
    </div>
  );
}
