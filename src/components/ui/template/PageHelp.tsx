'use client';

import { useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { Bug, CircleHelp, X } from 'lucide-react';
import { helpFor, type PageHelpEntry } from '@/lib/ui/pageHelp';

/** Opens the Ask Ceebuild panel on its "Report / suggest" tab (AssistantPanel listens). */
export const REPORT_EVENT = 'ceebuild:report';
export function openReportIssue() {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(REPORT_EVENT));
}

/**
 * Help (how-to for this page) + Report issue – common_ui.every_page of Puja's UI templates rev 1.
 * Mounted once in the ops shell (every page); a page may also place its own with a `help` entry.
 */
export function PageHelp({ help, className = '' }: { help?: PageHelpEntry; className?: string }) {
  const pathname = usePathname() ?? '/';
  const entry = help ?? helpFor(pathname);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => box.current && !box.current.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);
  useEffect(() => setOpen(false), [pathname]);

  return (
    <div ref={box} className={`relative flex items-center gap-1 ${className}`} data-speakask-ui data-page-help>
      <button type="button" onClick={() => setOpen((x) => !x)} aria-expanded={open} className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50" title="How to use this page">
        <CircleHelp className="h-3.5 w-3.5" /> Help
      </button>
      <button type="button" onClick={openReportIssue} className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50" title="Report a bug or ask for a change">
        <Bug className="h-3.5 w-3.5" /> Report issue
      </button>
      {open && (
        <div role="dialog" aria-label={entry.title} className="absolute right-0 top-full z-40 mt-1 w-[min(92vw,26rem)] rounded-lg border border-slate-200 bg-white p-3 text-xs text-slate-700 shadow-lg">
          <div className="mb-1 flex items-center gap-2">
            <span className="font-semibold text-slate-900">{entry.title}</span>
            {entry.screen && <span className="rounded bg-slate-100 px-1.5 text-[10px] font-semibold text-slate-500">{entry.screen}</span>}
            <button type="button" className="ml-auto rounded p-0.5 text-slate-500 hover:bg-slate-100" onClick={() => setOpen(false)} aria-label="Close help">
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <ol className="list-decimal space-y-1 pl-4">
            {entry.steps.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}
