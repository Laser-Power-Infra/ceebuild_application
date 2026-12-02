import Link from 'next/link';
import type { ReactNode } from 'react';
import { accountsFormAction } from '@/app/actions/accounts';

// Server-rendered building blocks of the Accounts pages (same look as the finance / RM pages).
// Forms post to accountsFormAction with a hidden op + back; the result comes back as ?ok= / ?err=.

export const rs = (n: number | null | undefined) => (n === null || n === undefined ? '–' : Math.round(n).toLocaleString('en-IN'));
export const lakh = (n: number | null | undefined) => (n === null || n === undefined ? '–' : `${(n / 1e5).toLocaleString('en-IN', { maximumFractionDigits: 2 })} L`);
export const fieldCls = 'rounded-md border border-slate-300 bg-white px-2 py-1 text-xs focus:border-blue-500 focus:outline-none';

export const ACCOUNTS_TABS = [
  { href: '/accounts', label: 'Dashboard' },
  { href: '/accounts/payments', label: 'Payables & payment plan' },
  { href: '/accounts/receivables', label: 'Receivables – short payments' },
  { href: '/accounts/bill-match', label: 'Galv / job-work bills' },
  { href: '/accounts/mapping', label: 'Order cost mapping' },
  { href: '/accounts/banking', label: 'Banking' },
  { href: '/accounts/lc-bg', label: 'LC / BG for banker' },
  { href: '/accounts/cashflow', label: '13-week cash flow' },
  { href: '/accounts/budget', label: 'Budget' },
  { href: '/accounts/statutory', label: 'Statutory & insurance' },
  { href: '/accounts/statutory-checks', label: 'GST / TDS checks' },
  { href: '/accounts/group', label: 'Inter-company' },
  { href: '/finance/reconciliation', label: 'Tally reconciliation ↗' },
  { href: '/accounts/settings', label: 'Settings' },
];

export function AccountsHeader({ title, sub, active, msg }: { title: string; sub: string; active: string; msg?: { ok?: string; err?: string } }) {
  return (
    <div className="flex flex-col gap-2">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-slate-900">{title}</h1>
        <p className="mt-0.5 text-[13px] text-slate-500">{sub}</p>
      </div>
      <nav className="flex flex-wrap gap-2 text-xs">
        {ACCOUNTS_TABS.map((t) => (
          <Link key={t.href} href={t.href} className={`rounded-full border px-3 py-1 ${t.href === active ? 'border-blue-600 bg-blue-50 font-semibold text-blue-700' : 'border-slate-200 text-slate-600 hover:border-blue-300'}`}>
            {t.label}
          </Link>
        ))}
      </nav>
      {msg?.err && <div className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-800">{msg.err}</div>}
      {msg?.ok && <div className="rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">{msg.ok}</div>}
    </div>
  );
}

export function Section({ id, title, actions, children, tone }: { id?: string; title: ReactNode; actions?: ReactNode; children: ReactNode; tone?: 'red' | 'amber' }) {
  const border = tone === 'red' ? 'border-rose-300' : tone === 'amber' ? 'border-amber-300' : 'border-slate-200';
  return (
    <section id={id} className={`rounded-xl border ${border} bg-white`}>
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-4 py-3">
        <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
        <div className="flex-1" />
        {actions}
      </div>
      <div className="p-4">{children}</div>
    </section>
  );
}

export function Tbl({ head, children, empty }: { head: string[]; children: ReactNode; empty?: string | false }) {
  return (
    <div className="overflow-x-auto">
      <table className="min-w-full text-xs">
        <thead>
          <tr className="border-b border-slate-100 text-left text-slate-500">{head.map((h, i) => <th key={`${h}${i}`} className="whitespace-nowrap px-2 py-1 font-semibold">{h}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-slate-50">{children}</tbody>
      </table>
      {empty && <p className="px-2 py-3 text-xs text-slate-500">{empty}</p>}
    </div>
  );
}
export const Td = ({ children, r, cls = '' }: { children?: ReactNode; r?: boolean; cls?: string }) => <td className={`whitespace-nowrap px-2 py-1 align-top ${r ? 'text-right tabular-nums' : ''} ${cls}`}>{children}</td>;

export function Kpi({ label, value, sub, tone, href }: { label: string; value: ReactNode; sub?: ReactNode; tone?: 'red' | 'amber' | 'green'; href?: string }) {
  const c = tone === 'red' ? 'border-rose-300 bg-rose-50' : tone === 'amber' ? 'border-amber-300 bg-amber-50' : tone === 'green' ? 'border-emerald-200 bg-emerald-50' : 'border-slate-200 bg-white';
  const body = (
    <div className={`rounded-xl border px-3 py-2 ${c}`}>
      <div className="text-[11px] text-slate-500">{label}</div>
      <div className="text-lg font-semibold tabular-nums text-slate-900">{value}</div>
      {sub && <div className="text-[11px] text-slate-500">{sub}</div>}
    </div>
  );
  return href ? <Link href={href}>{body}</Link> : body;
}

export function Badge({ children, tone }: { children: ReactNode; tone?: 'red' | 'amber' | 'green' | 'blue' | 'grey' }) {
  const c = tone === 'red' ? 'bg-rose-100 text-rose-800' : tone === 'amber' ? 'bg-amber-100 text-amber-800' : tone === 'green' ? 'bg-emerald-100 text-emerald-800' : tone === 'blue' ? 'bg-blue-100 text-blue-800' : 'bg-slate-100 text-slate-700';
  return <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ${c}`}>{children}</span>;
}
export const alertTone = (level: string): 'red' | 'amber' | 'green' | 'grey' => (level === 'EXPIRED' || level === 'MGMT' ? 'red' : level === 'D30' || level === 'D60' ? 'amber' : level === 'NO_DATE' ? 'grey' : 'green');
export const alertText = (level: string, days: number | null) => (level === 'EXPIRED' ? `Expired ${-(days ?? 0)} d ago` : level === 'NO_DATE' ? 'No date' : `${days} d left`);

/** A form posting to the Accounts action. `canEdit` false = nothing rendered. */
export function AForm({ op, back, children, canEdit = true, className = 'flex flex-wrap items-end gap-2', upload, id }: { op: string; back: string; children: ReactNode; canEdit?: boolean; className?: string; upload?: boolean; id?: string }) {
  if (!canEdit) return null;
  return (
    <form id={id} action={accountsFormAction} className={className} {...(upload ? { encType: 'multipart/form-data' } : {})}>
      <input type="hidden" name="op" value={op} />
      <input type="hidden" name="back" value={back} />
      {children}
    </form>
  );
}
export function F({ label, name, type = 'text', def, w = 'w-28', required, step, placeholder }: { label: string; name: string; type?: string; def?: string | number | null; w?: string; required?: boolean; step?: string; placeholder?: string }) {
  return (
    <label className="flex flex-col gap-0.5 text-[11px] text-slate-600">
      {label}
      <input name={name} type={type} defaultValue={def ?? undefined} required={required} step={step ?? (type === 'number' ? 'any' : undefined)} placeholder={placeholder} className={`${fieldCls} ${w}`} />
    </label>
  );
}
export function Sel({ label, name, options, def, w = 'w-32' }: { label: string; name: string; options: readonly (string | [string, string])[]; def?: string | null; w?: string }) {
  return (
    <label className="flex flex-col gap-0.5 text-[11px] text-slate-600">
      {label}
      <select name={name} defaultValue={def ?? undefined} className={`${fieldCls} ${w}`}>
        {options.map((o) => {
          const [v, l] = Array.isArray(o) ? o : [o, o];
          return <option key={v} value={v}>{l}</option>;
        })}
      </select>
    </label>
  );
}
export const Hidden = ({ name, value }: { name: string; value: string | number }) => <input type="hidden" name={name} value={value} />;
export function Submit({ children = 'Save', tone }: { children?: ReactNode; tone?: 'red' | 'green' }) {
  const c = tone === 'red' ? 'border-rose-300 text-rose-700 hover:bg-rose-50' : tone === 'green' ? 'border-emerald-400 bg-emerald-600 text-white hover:bg-emerald-700' : 'border-blue-600 bg-blue-600 text-white hover:bg-blue-700';
  return <button type="submit" className={`rounded-md border px-3 py-1 text-xs font-semibold ${c}`}>{children}</button>;
}
/** Collapsible "add / edit" block. */
export function Add({ label, children }: { label: string; children: ReactNode }) {
  return (
    <details className="mt-3 rounded-lg border border-dashed border-slate-300 px-3 py-2">
      <summary className="cursor-pointer text-xs font-semibold text-blue-700">{label}</summary>
      <div className="mt-2">{children}</div>
    </details>
  );
}
export const fileHref = (key: string) => `/api/attachments/${encodeURIComponent(key)}`;

export type SP = Promise<Record<string, string | string[] | undefined>>;
export async function readSP(sp: SP) {
  const o = await sp;
  const g = (k: string) => (typeof o[k] === 'string' ? (o[k] as string) : undefined);
  return { get: g, msg: { ok: g('ok'), err: g('err') } };
}
