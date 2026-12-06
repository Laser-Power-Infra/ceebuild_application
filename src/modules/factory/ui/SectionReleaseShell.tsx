import Link from 'next/link';
import type { ReactNode } from 'react';
import { RELEASE_STEPS, releaseStepHref, type ReleaseStep } from '@/lib/factory/sectionRelease';

/**
 * Section release (Puja 06-12-2026): one screen, three steps – part list & bar lengths, part drawings to validate,
 * production order with both drawings. The step pages are the existing ones (reused as they are); the old URLs render
 * this shell with their step picked.
 */
export function SectionReleaseShell({ step, orderId, children }: { step: ReleaseStep; orderId?: number | null; children: ReactNode }) {
  return (
    <div className="space-y-3 p-3 text-slate-900">
      <div>
        <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Factory · Plan &amp; job cards</div>
        <h1 className="text-xl font-semibold">Section release</h1>
        <p className="text-xs text-slate-600">Release a section for production in three steps. Pick the step:</p>
      </div>
      <nav className="flex flex-wrap gap-2" aria-label="Section release steps">
        {RELEASE_STEPS.map((s) => (
          <Link
            key={s.key}
            href={releaseStepHref(s.key, orderId)}
            aria-current={s.key === step.key ? 'page' : undefined}
            className={`rounded-lg border px-3 py-1.5 text-sm font-semibold ${s.key === step.key ? 'border-blue-700 bg-blue-700 text-white' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'}`}
          >
            {s.en}
          </Link>
        ))}
      </nav>
      <p className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs text-blue-900">{step.what}</p>
      <div>{children}</div>
    </div>
  );
}
