'use client';

import Link from 'next/link';
import { ChevronLeft, ChevronRight } from 'lucide-react';

export type Crumb = { label: string; href?: string; onClick?: () => void };

/** Breadcrumb after a tile click (common_ui.tile.click): "All › Group › Party" + Back (resets one level / all). */
export function TemplateBreadcrumb({ trail, onBack, backHref }: { trail: Crumb[]; onBack?: () => void; backHref?: string }) {
  if (trail.length <= 1 && !onBack && !backHref) return null;
  const back = 'inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50';
  return (
    <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-1 text-xs">
      {backHref ? (
        <Link href={backHref} className={back}>
          <ChevronLeft className="h-3 w-3" /> Back
        </Link>
      ) : onBack ? (
        <button type="button" onClick={onBack} className={back}>
          <ChevronLeft className="h-3 w-3" /> Back
        </button>
      ) : null}
      {trail.map((c, i) => {
        const last = i === trail.length - 1;
        const inner = last ? (
          <span className="font-semibold text-slate-900">{c.label}</span>
        ) : c.href ? (
          <Link href={c.href} className="text-blue-700 hover:underline">
            {c.label}
          </Link>
        ) : c.onClick ? (
          <button type="button" onClick={c.onClick} className="text-blue-700 hover:underline">
            {c.label}
          </button>
        ) : (
          <span className="text-slate-600">{c.label}</span>
        );
        return (
          <span key={`${i}-${c.label}`} className="inline-flex items-center gap-1">
            {i > 0 && <ChevronRight className="h-3 w-3 text-slate-400" />}
            {inner}
          </span>
        );
      })}
    </nav>
  );
}
