'use client';

import { useState, type ReactNode } from 'react';
import { Bug, CircleHelp, X } from 'lucide-react';
import { REPORT_EVENT } from '@/lib/ui/templateF';

/** "Report issue" (common_ui.every_page): opens the Ask Ceebuild panel on its Report tab (existing feedback form). */
export function ReportIssueButton({ screen }: { screen?: string }) {
  return (
    <button
      type="button"
      onClick={() => window.dispatchEvent(new CustomEvent(REPORT_EVENT, { detail: { screen: screen ?? null, page: window.location.pathname + window.location.search } }))}
      className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-300 bg-white px-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
      title="Report a problem on this page (goes to the development backlog)"
    >
      <Bug className="h-3.5 w-3.5" /> Report issue
    </button>
  );
}

/** "Help" (common_ui.every_page): how-to for this page, opened in place. */
export function PageHelp({ title, steps, notes }: { title: string; steps: string[]; notes?: string[] }) {
  const [open, setOpen] = useState(false);
  return (
    <span className="relative">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2 text-xs font-semibold ${open ? 'border-blue-500 bg-blue-50 text-blue-800' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'}`}
      >
        <CircleHelp className="h-3.5 w-3.5" /> Help
      </button>
      {open && (
        <div className="absolute right-0 top-9 z-40 w-[min(92vw,30rem)] rounded-xl border border-blue-200 bg-blue-50 p-3 text-left text-sm font-normal text-slate-800 shadow-lg">
          <div className="mb-1 flex items-center justify-between">
            <b>How to use: {title}</b>
            <button type="button" onClick={() => setOpen(false)} aria-label="Close help" className="text-slate-500 hover:text-slate-900">
              <X className="h-4 w-4" />
            </button>
          </div>
          <ol className="list-decimal space-y-0.5 pl-5">
            {steps.map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ol>
          {notes && notes.length > 0 && (
            <ul className="mt-2 list-disc space-y-0.5 pl-5 text-xs text-slate-600">
              {notes.map((s, i) => (
                <li key={i}>{s}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </span>
  );
}

/**
 * Page header of a template screen: screen id chip, title, sub line, page actions, Help and Report issue.
 * Wraps on phone; the help panel opens full width below.
 */
export function TemplateHeader({ screen, title, sub, help, notes, children }: { screen?: string; title: string; sub?: ReactNode; help: string[]; notes?: string[]; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-start gap-4">
      <div className="min-w-0 flex-1">
        <h1 className="flex flex-wrap items-center gap-2 text-xl font-semibold text-slate-900">
          {title}
          {/* Fix 25 (Puja 06-12-2026): no internal screen codes (SAT-01, FAC-02 …) shown to users; the code only goes with Report issue. */}
        </h1>
        {sub && <div className="text-xs text-slate-600">{sub}</div>}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {children}
        <PageHelp title={title} steps={help} notes={notes} />
        <ReportIssueButton screen={screen} />
      </div>
    </div>
  );
}
