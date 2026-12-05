import Link from 'next/link';
import type { ReactNode } from 'react';
import { MINI_LABEL, MINI_TILE, MINI_VALUE, miniTitle } from '@/lib/ui/miniTile';

// Small server-rendered building blocks shared by the stores / scrap / inward / TC / rework pages.

export const field = 'h-8 rounded border border-slate-300 bg-white px-2 text-sm';
export const btn = 'h-8 rounded bg-blue-600 px-3 text-sm font-semibold text-white hover:bg-blue-700';
export const btnGrey = 'h-8 rounded border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-700 hover:bg-slate-50';
export const th = 'border-b border-slate-300 bg-slate-100 px-2 py-1.5 text-left text-xs font-bold uppercase text-slate-700';
export const td = 'border-b border-slate-200 px-2 py-1 align-top text-[13px]';

export function Msg({ msg }: { msg?: string }) {
  if (!msg) return null;
  const err = msg.startsWith('ERR:');
  return <div className={`rounded p-2 text-sm ${err ? 'bg-red-50 text-red-800' : 'bg-green-50 text-green-800'}`}>{err ? msg.slice(4) : msg}</div>;
}

export function Tabs({ base, tabs, active, extra = '' }: { base: string; tabs: [key: string, label: string][]; active: string; extra?: string }) {
  return (
    <div className="flex flex-wrap gap-1 border-b">
      {tabs.map(([k, l]) => (
        <Link key={k} href={`${base}?tab=${k}${extra}`} className={`px-3 py-2 text-sm font-semibold ${active === k ? 'border-b-2 border-blue-600 text-blue-700' : 'text-slate-600 hover:text-slate-900'}`}>
          {l}
        </Link>
      ))}
    </div>
  );
}

export function Page({ title, sub, children }: { title: string; sub?: string; children: ReactNode }) {
  return (
    <div className="space-y-3 p-3 text-slate-900">
      <div className="flex flex-wrap items-baseline gap-3">
        <h1 className="text-xl font-bold">{title}</h1>
        {sub && <span className="text-xs text-slate-600">{sub}</span>}
      </div>
      {children}
    </div>
  );
}

export function Card({ title, children, tone = '' }: { title?: string; children: ReactNode; tone?: string }) {
  return (
    <section className={`rounded border border-slate-200 bg-white p-3 ${tone}`}>
      {title && <h2 className="mb-2 text-sm font-bold uppercase text-slate-700">{title}</h2>}
      {children}
    </section>
  );
}

/** Stores tile as a 1 cm mini tile (Puja 05-12-2026, src/lib/ui/miniTile.ts); the sub-text shows on hover. */
export function Tile({ label, value, sub, tone = 'bg-white' }: { label: string; value: ReactNode; sub?: ReactNode; tone?: string }) {
  const txt = (x: ReactNode) => (typeof x === 'string' || typeof x === 'number' ? String(x) : null);
  return (
    <div className={`${MINI_TILE} border-slate-200 ${tone}`} title={miniTitle(label, txt(value), txt(sub ?? null))}>
      <span className={MINI_LABEL}>{label}</span>
      <span className={MINI_VALUE}>{value}</span>
    </div>
  );
}

export const Back = ({ to }: { to: string }) => <input type="hidden" name="_back" value={to} />;

export const Table = ({ head, children, min = 800 }: { head: string[]; children: ReactNode; min?: number }) => (
  <div className="overflow-x-auto">
    <table className="w-full border-collapse bg-white" style={{ minWidth: min }}>
      <thead>
        <tr>{head.map((h, i) => <th key={i} className={th}>{h}</th>)}</tr>
      </thead>
      <tbody>{children}</tbody>
    </table>
  </div>
);

export const kg = (v: number | null | undefined) => (v === null || v === undefined ? '–' : Math.round(v * 10) / 10 + ' kg');
