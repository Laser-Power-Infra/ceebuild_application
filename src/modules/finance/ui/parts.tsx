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
    <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-900">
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
    <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
      <table className="min-w-full text-sm">
        <thead>
          <tr className="bg-slate-50 text-left">{head.map((h) => <th key={h} className="whitespace-nowrap px-4 py-2 text-xs font-semibold text-slate-500">{h}</th>)}</tr>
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
    <div className="flex flex-col gap-3">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">{title}</h1>
        <p className="text-xs text-slate-600">{sub}</p>
      </div>
      <nav className="flex flex-wrap items-center gap-1">
        {FINANCE_TABS.map((t) => (
          <Link key={t.href} href={t.href} className={t.href === active ? 'rounded-full bg-slate-800 px-3 py-1 text-xs font-semibold text-white' : 'rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-600 hover:bg-slate-200'}>
            {t.label}
          </Link>
        ))}
      </nav>
    </div>
  );
}
