'use client';

import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { breadcrumb, tileLines, type TemplateTone, type TileDef } from '@/lib/ui/template';

const TONE: Record<TemplateTone, string> = {
  green: 'border-emerald-300 bg-emerald-50 text-emerald-900',
  amber: 'border-amber-300 bg-amber-50 text-amber-900',
  red: 'border-rose-300 bg-rose-50 text-rose-900',
  blue: 'border-blue-300 bg-blue-50 text-blue-900',
  grey: 'border-slate-200 bg-white text-slate-900',
};

/**
 * Template tiles (common_ui.tile, Puja's UI templates rev 1): label, kg/MT, Rs in lakh (money roles only),
 * count. Clicking a tile filters the list below (`onSelect`) or opens `href`; the breadcrumb shows the path
 * and Back resets the filter. Tiles wrap on small screens.
 */
export function TemplateTiles({
  tiles,
  money = false,
  active = null,
  onSelect,
  page,
  className = '',
}: {
  tiles: TileDef[];
  money?: boolean;
  active?: string | null;
  onSelect?: (key: string | null) => void;
  /** Page name for the breadcrumb (shown only while a tile filter is active). */
  page?: string;
  className?: string;
}) {
  const crumbs = page ? breadcrumb(page, tiles, active) : [];
  return (
    <div className={`flex flex-col gap-2 ${className}`}>
      {active && onSelect && (
        <div className="flex flex-wrap items-center gap-2 text-xs" aria-label="Breadcrumb">
          <button type="button" onClick={() => onSelect(null)} className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-0.5 font-semibold text-slate-700 hover:bg-slate-50">
            <ArrowLeft className="h-3 w-3" /> Back
          </button>
          <span className="text-slate-500">{crumbs.join(' › ')}</span>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {tiles.map((t) => {
          const lines = tileLines(t, money);
          const on = active === t.key;
          const body = (
            <>
              <div className="text-[11px] font-semibold uppercase tracking-wide opacity-80">{t.label}</div>
              <div className="mt-0.5 flex flex-wrap items-baseline gap-x-2">
                {lines.length ? lines.map((l, i) => <span key={i} className={i === 0 ? 'text-lg font-bold tabular-nums' : 'text-xs font-semibold tabular-nums'}>{l}</span>) : <span className="text-lg font-bold">–</span>}
              </div>
              {t.sub && <div className="text-[11px] opacity-80">{t.sub}</div>}
            </>
          );
          const cls = `min-w-[140px] flex-1 basis-[150px] rounded-lg border px-3 py-2 text-left sm:flex-none ${TONE[t.tone ?? 'grey']} ${on ? 'ring-2 ring-blue-500' : ''}`;
          if (onSelect)
            return (
              <button key={t.key} type="button" aria-pressed={on} onClick={() => onSelect(on ? null : t.key)} className={`${cls} hover:shadow-sm`} data-speak>
                {body}
              </button>
            );
          if (t.href)
            return (
              <Link key={t.key} href={t.href} className={`${cls} hover:shadow-sm`} data-speak>
                {body}
              </Link>
            );
          return (
            <div key={t.key} className={cls} data-speak>
              {body}
            </div>
          );
        })}
      </div>
    </div>
  );
}
