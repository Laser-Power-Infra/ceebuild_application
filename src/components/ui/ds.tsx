import Link from 'next/link';
import type { ReactNode } from 'react';
import { MINI_LABEL, MINI_ROW, MINI_TILE, MINI_VALUE, miniTitle } from '@/lib/ui/miniTile';

// Ceebuild design system (Puja 05-12-2026: "ui k design ko thoda similarity pr lao, har section alag sa dikh rha h";
// model = the order page Overview / Production tab, "most beautifully designed"). One look for every section:
// breadcrumb + semibold title + grey sub line, rounded-xl white panels, slate-50 table heads with px-4 cells,
// segmented tabs, mini KPI tiles, thin progress bars. Server-safe (no hooks): use from server and client components.

export type Tone = 'neutral' | 'blue' | 'green' | 'amber' | 'red' | 'grey' | 'violet';

/** Class tokens – use these instead of local class strings so every page matches. */
export const ds = {
  page: 'flex flex-col gap-4 p-4 text-slate-900',
  crumb: 'text-xs font-bold text-slate-500',
  h1: 'text-xl font-semibold text-slate-900',
  h2: 'text-sm font-semibold text-slate-900',
  sub: 'text-xs text-slate-600',
  muted: 'text-xs text-slate-500',
  panel: 'rounded-xl border border-slate-200 bg-white',
  panelBody: 'p-4',
  panelHead: 'flex flex-wrap items-center gap-2 border-b border-slate-100 px-4 py-2.5',
  tableWrap: 'overflow-x-auto rounded-xl border border-slate-200 bg-white',
  table: 'min-w-full text-sm',
  thead: 'bg-slate-50 text-left text-xs font-semibold text-slate-500',
  th: 'px-4 py-2 text-left text-xs font-semibold text-slate-500 whitespace-nowrap',
  thNum: 'px-4 py-2 text-right text-xs font-semibold text-slate-500 whitespace-nowrap',
  tr: 'border-t border-slate-100',
  trHover: 'border-t border-slate-100 hover:bg-slate-50/60',
  td: 'px-4 py-2 align-top text-sm text-slate-700',
  tdNum: 'px-4 py-2 text-right align-top text-sm tabular-nums text-slate-700',
  tdStrong: 'px-4 py-2 align-top text-sm font-semibold text-slate-900',
  field: 'h-9 rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20',
  label: 'flex flex-col gap-1 text-xs font-semibold text-slate-600',
  btn: 'inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-4 text-sm font-semibold text-white shadow-sm hover:bg-blue-700 disabled:opacity-50',
  btnSecondary: 'inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50',
  btnSmall: 'inline-flex h-7 items-center justify-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50',
  btnDanger: 'inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-rose-600 px-4 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-50',
  link: 'font-semibold text-blue-700 hover:underline',
  segWrap: 'inline-flex w-fit flex-wrap rounded-lg border border-slate-200 bg-slate-50 p-0.5',
  seg: 'rounded-md px-3 py-1.5 text-xs font-semibold text-slate-500 hover:text-slate-900',
  segOn: 'rounded-md bg-white px-3 py-1.5 text-xs font-semibold text-slate-900 shadow-sm',
  chipRow: 'flex flex-wrap items-center gap-1',
  chip: 'rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-600 hover:bg-slate-200',
  chipOn: 'rounded-full bg-slate-800 px-3 py-1 text-xs font-semibold text-white',
  tiles: MINI_ROW,
} as const;

const PILL: Record<Tone, string> = {
  neutral: 'bg-slate-100 text-slate-700',
  grey: 'bg-slate-100 text-slate-500',
  blue: 'bg-blue-50 text-blue-700',
  green: 'bg-emerald-50 text-emerald-700',
  amber: 'bg-amber-50 text-amber-800',
  red: 'bg-rose-50 text-rose-700',
  violet: 'bg-violet-50 text-violet-700',
};
const NOTICE: Record<Tone, string> = {
  neutral: 'border-slate-200 bg-slate-50 text-slate-700',
  grey: 'border-slate-200 bg-slate-50 text-slate-600',
  blue: 'border-blue-200 bg-blue-50 text-blue-800',
  green: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  amber: 'border-amber-200 bg-amber-50 text-amber-900',
  red: 'border-rose-200 bg-rose-50 text-rose-800',
  violet: 'border-violet-200 bg-violet-50 text-violet-800',
};
const VALUE_TONE: Record<Tone, string> = { neutral: 'text-slate-900', grey: 'text-slate-500', blue: 'text-blue-700', green: 'text-emerald-700', amber: 'text-amber-700', red: 'text-rose-700', violet: 'text-violet-700' };

export const pillClass = (tone: Tone = 'neutral') => `inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold ${PILL[tone]}`;
export const noticeClass = (tone: Tone = 'neutral') => `rounded-xl border px-4 py-2.5 text-sm ${NOTICE[tone]}`;

export interface Crumb {
  label: ReactNode;
  href?: string;
}

/** Page frame: breadcrumb, title, sub line, actions on the right, then the content with even gaps. */
export function PageShell({ crumbs, title, sub, actions, children, className = '' }: { crumbs?: Crumb[]; title: ReactNode; sub?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={`${ds.page} ${className}`}>
      <PageTitle crumbs={crumbs} title={title} sub={sub} actions={actions} />
      {children}
    </div>
  );
}

/** The title block alone (for pages that keep their own wrapper). */
export function PageTitle({ crumbs, title, sub, actions }: { crumbs?: Crumb[]; title: ReactNode; sub?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-start gap-4">
      <div className="min-w-0">
        {crumbs && crumbs.length > 0 && (
          <p className={ds.crumb}>
            {crumbs.map((c, i) => (
              <span key={i}>
                {i > 0 && ' / '}
                {c.href ? <Link href={c.href} className="hover:underline">{c.label}</Link> : c.label}
              </span>
            ))}
          </p>
        )}
        <h1 className={ds.h1}>{title}</h1>
        {sub && <div className={ds.sub}>{sub}</div>}
      </div>
      {actions && (
        <>
          <div className="flex-1" />
          <div className="flex flex-wrap items-center gap-2 self-center">{actions}</div>
        </>
      )}
    </div>
  );
}

/** White rounded panel with an optional title row (title left, `right` on the right). */
export function Panel({ title, right, children, pad = true, className = '', id }: { title?: ReactNode; right?: ReactNode; children: ReactNode; pad?: boolean; className?: string; id?: string }) {
  return (
    <section id={id} className={`${ds.panel} ${className}`}>
      {(title || right) && (
        <div className={ds.panelHead}>
          {title && <h2 className={ds.h2}>{title}</h2>}
          {right && <div className="ml-auto flex flex-wrap items-center gap-2">{right}</div>}
        </div>
      )}
      <div className={pad ? ds.panelBody : ''}>{children}</div>
    </section>
  );
}

/** Table in a rounded panel. `num` = indexes of right-aligned (number) columns. Rows as children (<tr className={ds.tr}>). */
export function DataTable({ head, num = [], children, minWidth, empty }: { head: ReactNode[]; num?: number[]; children: ReactNode; minWidth?: number; empty?: ReactNode }) {
  const hasRows = Array.isArray(children) ? children.flat().some(Boolean) : !!children;
  return (
    <div className={ds.tableWrap}>
      <table className={ds.table} style={minWidth ? { minWidth } : undefined}>
        <thead className={ds.thead}>
          <tr>{head.map((h, i) => <th key={i} className={num.includes(i) ? ds.thNum : ds.th}>{h}</th>)}</tr>
        </thead>
        <tbody>
          {hasRows ? children : (
            <tr>
              <td colSpan={head.length} className="px-4 py-6 text-center text-sm text-slate-500">{empty ?? 'Nothing to show.'}</td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

/** Segmented tabs as links (server pages). */
export function SegTabs({ tabs, active, hrefFor }: { tabs: [key: string, label: ReactNode][]; active: string; hrefFor: (key: string) => string }) {
  return (
    <div role="tablist" className={ds.segWrap}>
      {tabs.map(([k, l]) => (
        <Link key={k} role="tab" aria-selected={active === k} href={hrefFor(k)} className={active === k ? ds.segOn : ds.seg}>
          {l}
        </Link>
      ))}
    </div>
  );
}

export function Pill({ tone = 'neutral', children, title }: { tone?: Tone; children: ReactNode; title?: string }) {
  return <span className={pillClass(tone)} title={title}>{children}</span>;
}

export function Notice({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
  return <div className={noticeClass(tone)}>{children}</div>;
}

/** ?msg= / ?err= banner (msg starting "ERR:" = error). */
export function FlashMsg({ msg, err }: { msg?: string | null; err?: string | null }) {
  const isErr = !!err || !!msg?.startsWith('ERR:');
  const text = err || (msg?.startsWith('ERR:') ? msg.slice(4) : msg);
  if (!text) return null;
  return <Notice tone={isErr ? 'red' : 'green'}>{text}</Notice>;
}

/** Mini KPI tile (same as the order page tiles). */
export function KpiTile({ label, value, tone = 'neutral', title, href }: { label: string; value: ReactNode; tone?: Tone; title?: string; href?: string }) {
  const t = title ?? (typeof value === 'string' || typeof value === 'number' ? miniTitle(label, value) : label);
  const body = (
    <>
      <span className={MINI_LABEL}>{label}</span>
      <span className={`${MINI_VALUE} ${VALUE_TONE[tone]}`}>{value}</span>
    </>
  );
  const cls = `${MINI_TILE} border-slate-200 bg-white ${href ? 'hover:border-blue-300' : ''}`;
  return href ? <Link href={href} title={t} className={cls}>{body}</Link> : <div title={t} className={cls}>{body}</div>;
}

/** Thin progress bar (order page style): blue, green at 100 %. */
export function ProgressBar({ pct, width = 'w-16' }: { pct: number | null | undefined; width?: string }) {
  const p = Math.max(0, Math.min(100, pct ?? 0));
  return (
    <div className={`h-1 rounded-full bg-slate-100 ${width}`}>
      <div className={`h-1 rounded-full ${p >= 100 ? 'bg-emerald-500' : 'bg-blue-500'}`} style={{ width: `${p}%` }} />
    </div>
  );
}

/** Empty state inside a panel. */
export function EmptyState({ children }: { children: ReactNode }) {
  return <div className="rounded-xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-500">{children}</div>;
}
