// Server-safe UI pieces for the controls pages (same look as src/modules/rm/ui/parts.tsx).
import type { ReactNode } from 'react';

export const field =
  'w-full rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 text-xs font-medium text-slate-900 focus:border-blue-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20';
export const btn = 'inline-flex items-center rounded-md bg-blue-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-blue-700';
export const btnOutline = 'inline-flex items-center rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50';
export const th = 'px-2 py-1.5 text-left text-[11px] font-semibold uppercase tracking-wide text-slate-500';
export const td = 'px-2 py-1.5 align-top text-xs text-slate-700';

export type Tone = 'slate' | 'green' | 'amber' | 'red' | 'blue';
const TONES: Record<Tone, string> = {
  slate: 'bg-slate-100 text-slate-700',
  green: 'bg-emerald-100 text-emerald-800',
  amber: 'bg-amber-100 text-amber-800',
  red: 'bg-rose-100 text-rose-800',
  blue: 'bg-blue-100 text-blue-800',
};

export function Badge({ tone = 'slate', children }: { tone?: Tone; children: ReactNode }) {
  return <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${TONES[tone]}`}>{children}</span>;
}

export function Card({ title, actions, children, id }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; id?: string }) {
  return (
    <section id={id} className="rounded-xl border border-slate-200 bg-white">
      {(title || actions) && (
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-4 py-3">
          {title && <h3 className="text-sm font-semibold text-slate-900">{title}</h3>}
          <div className="flex-1" />
          {actions}
        </div>
      )}
      <div className="p-4">{children}</div>
    </section>
  );
}

export function PageHead({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div>
      <h1 className="text-xl font-semibold text-slate-900">{title}</h1>
      {children && <p className="mt-1 max-w-4xl text-xs text-slate-500">{children}</p>}
    </div>
  );
}

/** ?msg= / ?err= after a form action. */
export function Flash({ msg, err }: { msg?: string; err?: string }) {
  if (!msg && !err) return null;
  return err ? (
    <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">{err}</p>
  ) : (
    <p className="whitespace-pre-wrap break-all rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{msg}</p>
  );
}

/** Hidden "back" field: the action returns to this page (with the same query). */
export const Back = ({ to }: { to: string }) => <input type="hidden" name="back" value={to} />;

export const fmtDt = (s: string | Date | null | undefined) =>
  s ? new Date(s).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' }) : '–';
export const fmtRs = (n: number | null | undefined) => (n === null || n === undefined ? '–' : `Rs ${Math.round(n).toLocaleString('en-IN')}`);

export function Tabs({ base, current, tabs }: { base: string; current: string; tabs: { key: string; label: string }[] }) {
  return (
    <div className="flex flex-wrap gap-1 border-b border-slate-200">
      {tabs.map((t) => (
        <a key={t.key} href={`${base}${base.includes('?') ? '&' : '?'}view=${t.key}`} className={`rounded-t-md px-3 py-1.5 text-xs font-semibold ${current === t.key ? 'border border-b-white border-slate-200 bg-white text-blue-700' : 'text-slate-500 hover:text-slate-800'}`}>
          {t.label}
        </a>
      ))}
    </div>
  );
}
