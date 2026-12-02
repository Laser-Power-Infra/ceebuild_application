import Link from 'next/link';
import type { ReactNode } from 'react';

export const GROWTH_TABS = [
  { href: '/growth', label: 'Home' },
  { href: '/costing/enquiries', label: 'Enquiries pipeline' },
  { href: '/growth/prospects', label: 'Prospects' },
  { href: '/growth/registrations', label: 'Vendor registrations' },
  { href: '/growth/followups', label: 'Follow-ups' },
  { href: '/growth/lost', label: 'Lost by reason' },
  { href: '/growth/credentials', label: 'Credentials' },
  { href: '/growth/leads', label: 'Leads (portals, website)' },
  { href: '/growth/social', label: 'Social, posters, campaigns' },
  { href: '/growth/tenders', label: 'Tenders' },
  { href: '/growth/pricing', label: 'Pricing intelligence' },
  { href: '/growth/settings', label: 'Settings' },
];

export function GrowthHeader({ title, active, children }: { title: string; active: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-1">
        {GROWTH_TABS.map((t) => (
          <Link
            key={t.href}
            href={t.href}
            className={`rounded-full border px-3 py-0.5 text-[12px] font-semibold ${t.href === active ? 'border-blue-700 bg-blue-700 text-white' : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'}`}
          >
            {t.label}
          </Link>
        ))}
      </div>
      <h1 className="text-xl font-semibold text-slate-900">{title}</h1>
      {children && <div className="text-xs text-slate-700">{children}</div>}
    </div>
  );
}

/** Home tile: title, big value, lines, opens its list. */
export function Tile({ title, href, value, tone = 'slate', children }: { title: string; href: string; value: ReactNode; tone?: 'slate' | 'red' | 'amber' | 'green' | 'blue'; children?: ReactNode }) {
  const border = { slate: 'border-slate-200', red: 'border-rose-300', amber: 'border-amber-300', green: 'border-emerald-300', blue: 'border-blue-300' }[tone];
  return (
    <Link href={href} className={`flex w-64 shrink-0 flex-col gap-1 rounded-xl border-2 ${border} bg-white p-3 hover:shadow`}>
      <div className="text-[11px] font-bold uppercase tracking-wide text-slate-600">{title}</div>
      <div className="text-xl font-semibold text-slate-900">{value}</div>
      <div className="text-[12px] text-slate-700">{children}</div>
    </Link>
  );
}

export const dash = '–';
export const fmtDate = (d: Date | string | null | undefined) => {
  if (!d) return dash;
  const s = typeof d === 'string' ? d : d.toISOString();
  return `${s.slice(8, 10)}-${s.slice(5, 7)}-${s.slice(0, 4)}`;
};
export const ymd = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
export const rs = (n: number | null | undefined) => (n === null || n === undefined ? dash : `Rs ${Math.round(n).toLocaleString('en-IN')}`);
export const pctTxt = (n: number | null | undefined) => (n === null || n === undefined ? dash : `${n} %`);
export const Pending = ({ children = 'pending input' }: { children?: ReactNode }) => <span className="rounded bg-amber-100 px-1 text-[11px] font-semibold text-amber-900">{children}</span>;
