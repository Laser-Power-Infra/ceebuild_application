'use client';

import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { breadcrumb, tileLines, type TemplateTone, type TileDef } from '@/lib/ui/template';

const TONE: Record<TemplateTone, string> = {
  green: 'border-cb-ok/40 bg-cb-ok-soft text-cb-fg',
  amber: 'border-cb-warn/40 bg-cb-warn-soft text-cb-fg',
  red: 'border-cb-bad/40 bg-cb-bad-soft text-cb-fg',
  blue: 'border-blue-300 bg-blue-50 text-cb-fg',
  grey: 'border-cb-line bg-white text-cb-fg',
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
              <div className="text-[0.78rem] font-semibold tracking-[.02em] text-cb-muted">{t.label}</div>
              <div className="mt-0.5 flex flex-wrap items-baseline gap-x-2">
                {lines.length ? lines.map((l, i) => <span key={i} className={i === 0 ? 'font-head text-[clamp(1.35rem,2.2vw,1.8rem)] font-extrabold leading-tight tabular-nums' : 'text-xs font-semibold tabular-nums'}>{l}</span>) : <span className="font-head text-2xl font-extrabold">–</span>}
              </div>
              {t.sub && <div className="text-[0.7rem] text-cb-faint">{t.sub}</div>}
            </>
          );
          const cls = `min-w-[140px] flex-1 basis-[150px] rounded-[14px] border px-[14px] pb-[10px] pt-[14px] text-left shadow-cb sm:flex-none ${TONE[t.tone ?? 'grey']} ${on ? 'border-blue-600 outline outline-[3px] outline-offset-2 outline-blue-600' : ''}`;
          if (onSelect)
            return (
              <button key={t.key} type="button" aria-pressed={on} onClick={() => onSelect(on ? null : t.key)} className={`${cls} hover:border-blue-600`} data-speak>
                {body}
              </button>
            );
          if (t.href)
            return (
              <Link key={t.key} href={t.href} className={`${cls} hover:border-blue-600`} data-speak>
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
