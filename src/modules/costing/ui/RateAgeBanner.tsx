'use client';

import { useState } from 'react';
import Link from 'next/link';
import { AlertTriangle } from 'lucide-react';
import { dmy, type RateAgeReport } from '@/lib/costing/rateAge';
import { inr, td, th } from './shared';

/**
 * Costing-page rate banner (Puja 06-12-2026): one line + [Update rates] + a collapsed table of only the rates
 * this costing uses (same rate = one row), oldest first; red over RED_DAYS, amber over OK_DAYS.
 */
export function RateAgeBanner({
  report,
  backHref,
  gate,
  override,
  isAdmin = false,
  onOverride,
}: {
  report: RateAgeReport;
  backHref: string;
  gate?: { ok: boolean; reason: string | null; overridden: boolean } | null;
  override?: { reason: string; by: string | null; at: string } | null;
  isAdmin?: boolean;
  onOverride?: (reason: string) => Promise<void> | void;
}) {
  const [open, setOpen] = useState(false);
  if (!report.groups.length) return null;
  const href = `/admin/costing?ids=${report.ids.join(',')}&back=${encodeURIComponent(backHref)}`;
  const tone = report.tone === 'red' ? 'border-rose-300 bg-rose-50 text-rose-900' : report.tone === 'amber' ? 'border-amber-300 bg-amber-50 text-amber-900' : 'border-slate-200 bg-white text-slate-700';
  return (
    <div className={`rounded-lg border px-3 py-2 text-xs ${tone}`}>
      <div className="flex flex-wrap items-center gap-2">
        {report.banner ? (
          <span className="inline-flex items-center gap-1.5 font-semibold">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" /> {report.banner}
          </span>
        ) : (
          <span>All {report.groups.length} rate group(s) this costing uses are within {report.limits.okDays} days.</span>
        )}
        {report.banner && (
          <Link href={href} className="inline-flex h-7 items-center rounded bg-blue-600 px-2 font-semibold text-white hover:bg-blue-700">
            Update rates
          </Link>
        )}
        <button type="button" className="font-semibold text-blue-800 hover:underline" onClick={() => setOpen(!open)}>
          {open ? 'Hide' : 'Show'} rates used ({report.groups.length})
        </button>
      </div>
      {gate && !gate.ok && (
        <div className="mt-1 flex flex-wrap items-center gap-2 font-semibold text-rose-900">
          Offer PDF blocked: rate(s) older than {report.limits.redDays} days.
          {isAdmin && onOverride && (
            <button
              type="button"
              className="rounded border border-rose-400 bg-white px-2 py-0.5 text-rose-800 hover:bg-rose-100"
              onClick={() => {
                const reason = window.prompt(`Override the old-rate block for this offer – reason (logged):`);
                if (reason && reason.trim()) void onOverride(reason.trim());
              }}
            >
              Admin override
            </button>
          )}
        </div>
      )}
      {gate?.overridden && override && (
        <div className="mt-1 text-amber-900">
          Old rates overridden by {override.by ?? 'Admin'} on {dmy(override.at.slice(0, 10))}: {override.reason}
        </div>
      )}
      {open && (
        <table className="mt-2 w-full max-w-3xl border-collapse bg-white text-slate-800">
          <thead>
            <tr>
              <th className={th}>Item</th>
              <th className={`${th} text-right`}>Rate used</th>
              <th className={th}>Last updated</th>
              <th className={`${th} text-right`}>Age</th>
            </tr>
          </thead>
          <tbody>
            {report.groups.map((g) => (
              <tr key={`${g.kind}|${g.ids.join(',')}`} className={g.tone === 'red' ? 'bg-rose-50 text-rose-900' : g.tone === 'amber' ? 'bg-amber-50 text-amber-900' : ''}>
                <td className={td}>{g.label}</td>
                <td className={`${td} text-right`}>
                  {g.unit.startsWith('Rs') ? `₹${inr(g.value)}` : inr(g.value)} {g.unit.replace(/^Rs/, '').replace(/^\//, '/') || ''}
                </td>
                <td className={td}>{dmy(g.effectiveFrom)}</td>
                <td className={`${td} text-right font-semibold`}>{g.days} d</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
