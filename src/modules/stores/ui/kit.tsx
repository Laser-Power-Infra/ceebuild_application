import Link from 'next/link';
import type { ReactNode } from 'react';
import { MINI_LABEL, MINI_TILE, MINI_VALUE, miniTitle } from '@/lib/ui/miniTile';
import { ds, FlashMsg, PageTitle } from '@/components/ui/ds';

// Small server-rendered building blocks shared by the stores / scrap / inward / TC / rework pages – in the common
// design system (src/components/ui/ds.tsx, Puja 05-12-2026).

export const field = ds.field;
export const btn = ds.btn;
export const btnGrey = ds.btnSecondary;
export const th = ds.th;
export const td = `${ds.td} border-t border-slate-100`;

export function Msg({ msg }: { msg?: string }) {
  return <FlashMsg msg={msg} />;
}

/** Puja 06-12-2026: page tabs are sub-items in the left panel – here only the open tab's name as a small heading. */
export function Tabs({ tabs, active }: { base: string; tabs: [key: string, label: string][]; active: string; extra?: string }) {
  const label = tabs.find(([k]) => k === active)?.[1];
  return label ? <h2 className="text-sm font-semibold text-slate-800">{label}</h2> : null;
}

export function Page({ title, sub, children }: { title: string; sub?: string; children: ReactNode }) {
  return (
    <div className={ds.page}>
      <PageTitle title={title} sub={sub} />
      {children}
    </div>
  );
}

export function Card({ title, children, tone = '', id }: { title?: string; children: ReactNode; tone?: string; id?: string }) {
  return (
    <section id={id} className={`${ds.panel} p-4 ${tone}`}>
      {title && <h2 className={`mb-3 ${ds.h2}`}>{title}</h2>}
      {children}
    </section>
  );
}

/** Stores tile as a 1 cm mini tile (Puja 05-12-2026, src/lib/ui/miniTile.ts); the sub-text shows on hover. */
export function Tile({ label, value, sub, tone = 'bg-white', href, active }: { label: string; value: ReactNode; sub?: ReactNode; tone?: string; href?: string; active?: boolean }) {
  const txt = (x: ReactNode) => (typeof x === 'string' || typeof x === 'number' ? String(x) : null);
  if (href)
    return (
      <Link href={href} className={`${MINI_TILE} ${active ? 'border-blue-600 outline outline-2 outline-blue-600' : 'border-slate-200'} ${tone} hover:border-blue-400`} title={miniTitle(label, txt(value), txt(sub ?? null))}>
        <span className={MINI_LABEL}>{label}</span>
        <span className={MINI_VALUE}>{value}</span>
      </Link>
    );
  return (
    <div className={`${MINI_TILE} border-slate-200 ${tone}`} title={miniTitle(label, txt(value), txt(sub ?? null))}>
      <span className={MINI_LABEL}>{label}</span>
      <span className={MINI_VALUE}>{value}</span>
    </div>
  );
}

export const Back = ({ to }: { to: string }) => <input type="hidden" name="_back" value={to} />;

export const Table = ({ head, children, min = 800 }: { head: string[]; children: ReactNode; min?: number }) => (
  <div className={ds.tableWrap}>
    <table className={ds.table} style={{ minWidth: min }}>
      <thead className={ds.thead}>
        <tr>{head.map((h, i) => <th key={i} className={th}>{h}</th>)}</tr>
      </thead>
      <tbody>{children}</tbody>
    </table>
  </div>
);

export const kg = (v: number | null | undefined) => (v === null || v === undefined ? '–' : Math.round(v * 10) / 10 + ' kg');
