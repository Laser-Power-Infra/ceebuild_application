import Link from 'next/link';
import type { ReactNode } from 'react';
import { accountsFormAction } from '@/app/actions/accounts';
import { ds, KpiTile } from '@/components/ui/ds';
import { TallyFreshLine } from '@/modules/finance/ui/TallyFreshLine';

// Server-rendered building blocks of the Accounts pages (same look as the finance / RM pages).
// Forms post to accountsFormAction with a hidden op + back; the result comes back as ?ok= / ?err=.

export const rs = (n: number | null | undefined) => (n === null || n === undefined ? '–' : Math.round(n).toLocaleString('en-IN'));
export const lakh = (n: number | null | undefined) => (n === null || n === undefined ? '–' : `${(n / 1e5).toLocaleString('en-IN', { maximumFractionDigits: 2 })} L`);
export const fieldCls = ds.field;

export const ACCOUNTS_TABS = [
  { href: '/accounts', label: 'Dashboard' },
  { href: '/accounts/payments', label: 'Payables & payment plan' },
  { href: '/accounts/receivables', label: 'Receivables – short payments' },
  { href: '/accounts/bill-match', label: 'Galv / job-work bills' },
  { href: '/accounts/mapping', label: 'Order cost mapping' },
  { href: '/accounts/sales-map', label: 'Tally sales ↔ orders' },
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

// Puja 06-12-2026: the Accounts pages are sub-items of Accounts in the left panel (src/lib/ui/hubNav.ts PAGE_TABS) –
// no tab row here. `tally`: the page uses Tally data → one line with the period and the last import.
export function AccountsHeader({ title, sub, msg, tally = false }: { title: string; sub: string; active?: string; msg?: { ok?: string; err?: string }; tally?: boolean }) {
  return (
    <div className="flex flex-col gap-3">
      <div>
        <h1 className={ds.h1}>{title}</h1>
        {tally && <TallyFreshLine />}
        <p className={ds.sub}>{sub}</p>
      </div>
      {msg?.err && <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-sm text-rose-800">{msg.err}</div>}
      {msg?.ok && <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-800">{msg.ok}</div>}
    </div>
  );
}

export function Section({ id, title, actions, children, tone }: { id?: string; title: ReactNode; actions?: ReactNode; children: ReactNode; tone?: 'red' | 'amber' }) {
  const border = tone === 'red' ? 'border-rose-300' : tone === 'amber' ? 'border-amber-300' : 'border-slate-200';
  return (
    <section id={id} className={`rounded-xl border ${border} bg-white`}>
      <div className={ds.panelHead}>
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
      <table className={ds.table}>
        <thead>
          <tr className="bg-slate-50 text-left">{head.map((h, i) => <th key={`${h}${i}`} className={ds.th}>{h}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-slate-100">{children}</tbody>
      </table>
      {empty && <p className="px-4 py-4 text-sm text-slate-500">{empty}</p>}
    </div>
  );
}
export const Td = ({ children, r, cls = '' }: { children?: ReactNode; r?: boolean; cls?: string }) => <td className={`whitespace-nowrap px-4 py-2 align-top text-slate-700 ${r ? 'text-right tabular-nums' : ''} ${cls}`}>{children}</td>;

export function Kpi({ label, value, sub, tone, href }: { label: string; value: ReactNode; sub?: ReactNode; tone?: 'red' | 'amber' | 'green'; href?: string }) {
  // Mini tile like every page (design system); the sub line goes to the hover text.
  const txt = (x: ReactNode) => (typeof x === 'string' || typeof x === 'number' ? String(x) : '');
  return <KpiTile label={label} value={value} tone={tone ?? 'neutral'} href={href} title={[label, txt(value), txt(sub)].filter(Boolean).join(' · ')} />;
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
    <label className={ds.label}>
      {label}
      <input name={name} type={type} defaultValue={def ?? undefined} required={required} step={step ?? (type === 'number' ? 'any' : undefined)} placeholder={placeholder} className={`${fieldCls} ${w}`} />
    </label>
  );
}
export function Sel({ label, name, options, def, w = 'w-32' }: { label: string; name: string; options: readonly (string | [string, string])[]; def?: string | null; w?: string }) {
  return (
    <label className={ds.label}>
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
  return <button type="submit" className={`inline-flex h-9 items-center rounded-lg border px-4 text-sm font-semibold ${c}`}>{children}</button>;
}
/** Collapsible "add / edit" block. */
export function Add({ label, children }: { label: string; children: ReactNode }) {
  return (
    <details className="mt-3 rounded-xl border border-dashed border-slate-300 px-4 py-2.5">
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
