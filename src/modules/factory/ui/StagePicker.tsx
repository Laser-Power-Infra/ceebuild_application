import Link from 'next/link';
import { tr, type Lang } from '@/lib/ui/hub';
import { ENTRY_STAGES, stageHref } from '@/lib/factory/stageEntry';

/**
 * Stage picker of the "Stage entry" screen (Puja 06-12-2026): pick the stage, then enter lot by lot with the sample
 * check. Shown on /receive?home=production (lot stages) and on /factory/rework (Rework). Server-safe.
 */
export function StagePicker({ active, lang = 'en' }: { active: string; lang?: Lang }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-white px-3 py-2" style={{ marginBottom: 12 }}>
      <div className="text-xs font-semibold text-slate-600" style={{ marginBottom: 6 }}>{tr(lang, 'Pick the stage', 'स्टेज चुनें')}</div>
      <nav className="flex flex-wrap gap-2" aria-label="Stage">
        {ENTRY_STAGES.map((s) => {
          const on = s.key === active;
          return (
            <Link
              key={s.key}
              href={stageHref(s)}
              aria-current={on ? 'page' : undefined}
              className={`rounded-lg border px-3 py-1.5 text-sm font-semibold ${on ? 'border-blue-700 bg-blue-700 text-white' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'}`}
            >
              {tr(lang, s.en, s.hi)}
            </Link>
          );
        })}
      </nav>
      <p className="text-xs text-slate-500" style={{ margin: '6px 0 0' }}>
        {tr(
          lang,
          'Enter lot by lot: each card line (or cut-stock lot) with the pieces done and the sample check. The first piece of a mark on each setup must pass the stage inspection before the rest is entered (QA).',
          'लॉट दर लॉट भरें: हर कार्ड लाइन के पीस और सैंपल जाँच। हर सेटअप पर मार्क का पहला पीस जाँच में पास होना चाहिए।',
        )}
      </p>
    </div>
  );
}
