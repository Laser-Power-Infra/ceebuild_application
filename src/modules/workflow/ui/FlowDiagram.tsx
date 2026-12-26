import Link from 'next/link';
import { ROLES, type HubRole } from '@/lib/ui/hub';
import { SIDE_INPUTS, STAGES, stageNo, type FlowStage, type FlowWho, type SideInput } from '@/lib/workflow/stages';

/** Colour per role (chips and the left edge of each stage box). */
const ROLE_TONE: Record<HubRole, { chip: string; edge: string }> = {
  office: { chip: 'bg-blue-100 text-blue-800 ring-blue-200', edge: 'border-l-blue-500' },
  admin: { chip: 'bg-purple-100 text-purple-800 ring-purple-200', edge: 'border-l-purple-500' },
  production: { chip: 'bg-orange-100 text-orange-800 ring-orange-200', edge: 'border-l-orange-500' },
  factoryView: { chip: 'bg-orange-100 text-orange-800 ring-orange-200', edge: 'border-l-orange-500' },
  qc: { chip: 'bg-teal-100 text-teal-800 ring-teal-200', edge: 'border-l-teal-500' },
  purchase: { chip: 'bg-amber-100 text-amber-900 ring-amber-200', edge: 'border-l-amber-500' },
  accounts: { chip: 'bg-emerald-100 text-emerald-800 ring-emerald-200', edge: 'border-l-emerald-500' },
  management: { chip: 'bg-slate-200 text-slate-800 ring-slate-300', edge: 'border-l-slate-500' },
};
const LEGEND: HubRole[] = ['office', 'admin', 'production', 'qc', 'purchase', 'accounts', 'management'];

const whoLabel = (w: FlowWho) => (w.person ? `${ROLES[w.role].label} (${w.person})` : ROLES[w.role].label);

export function RoleChip({ who }: { who: FlowWho }) {
  return <span className={`inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ${ROLE_TONE[who.role].chip}`}>{whoLabel(who)}</span>;
}

export function RoleLegend() {
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
      <span className="font-semibold">Who does it:</span>
      {LEGEND.map((r) => <RoleChip key={r} who={{ role: r }} />)}
    </div>
  );
}

/** Arrow between two boxes: down on phones, right from md up. */
function Arrow({ className = '' }: { className?: string }) {
  return (
    <span aria-hidden className={`flex items-center justify-center text-slate-400 ${className}`}>
      <svg viewBox="0 0 24 24" className="h-5 w-5 rotate-90 md:rotate-0" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round">
        <path d="M4 12h15M13 6l6 6-6 6" />
      </svg>
    </span>
  );
}
function DownArrow() {
  return (
    <span aria-hidden className="flex justify-center text-slate-300">
      <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 4v15M6 13l6 6 6-6" />
      </svg>
    </span>
  );
}

const feedsOf = (stageId: string): SideInput[] => SIDE_INPUTS.filter((i) => i.feeds.includes(stageId));

function InputBox({ input }: { input: SideInput }) {
  return (
    <div className="rounded-lg border border-dashed border-indigo-300 bg-indigo-50 px-3 py-2 text-xs text-indigo-900">
      <div className="font-semibold">{input.title}</div>
      <div className="mt-0.5 text-indigo-800/80">{input.what}</div>
      <div className="mt-1 flex flex-wrap items-center gap-1">
        <span className="font-semibold">Feeds:</span>
        {input.feeds.map((f) => (
          <a key={f} href={`#stage-${f}`} className="rounded bg-white px-1.5 py-0.5 ring-1 ring-indigo-200 hover:bg-indigo-100">
            {stageNo(f)}. {STAGES.find((s) => s.id === f)?.title}
          </a>
        ))}
        {input.links.map((l) => (
          <Link key={l.href} href={l.href} className="ml-auto text-indigo-700 underline">
            {l.label}
          </Link>
        ))}
      </div>
    </div>
  );
}

/** The whole flow on one screen: side inputs on top, the numbered main line, Tally under it. */
export function FlowAtAGlance() {
  return (
    <div className="flex flex-col gap-3">
      <div className="grid gap-2 md:grid-cols-3">
        {SIDE_INPUTS.map((i) => <InputBox key={i.id} input={i} />)}
      </div>
      <ol className="flex flex-col items-stretch gap-1 md:flex-row md:flex-wrap md:items-center">
        {STAGES.map((s, i) => (
          <li key={s.id} className="flex flex-col items-stretch md:flex-row md:items-center">
            <a
              href={`#stage-${s.id}`}
              className={`flex min-w-[9rem] flex-col gap-1 rounded-lg border border-slate-200 border-l-4 bg-white px-3 py-2 shadow-sm hover:bg-slate-50 ${ROLE_TONE[s.who[0].role].edge}`}
            >
              <span className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-slate-900 text-[11px] font-bold text-white">{i + 1}</span>
                {s.title}
              </span>
              <span className="text-[11px] text-slate-500">{s.who.map(whoLabel).join(' · ')}</span>
              {feedsOf(s.id).length > 0 && <span className="text-[10px] font-semibold text-indigo-700">+ {feedsOf(s.id).map((f) => f.title).join(', ')}</span>}
            </a>
            {i < STAGES.length - 1 && <Arrow className="py-0.5 md:px-1 md:py-0" />}
          </li>
        ))}
      </ol>
    </div>
  );
}

function StageCard({ stage, n }: { stage: FlowStage; n: number }) {
  const inputs = feedsOf(stage.id);
  return (
    <section id={`stage-${stage.id}`} className={`scroll-mt-20 rounded-xl border border-slate-200 border-l-4 bg-white p-4 shadow-sm ${ROLE_TONE[stage.who[0].role].edge}`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-slate-900 text-sm font-bold text-white">{n}</span>
        <h2 className="text-base font-bold text-slate-900">{stage.title}</h2>
        <div className="flex flex-wrap gap-1">{stage.who.map((w) => <RoleChip key={w.role + (w.person ?? '')} who={w} />)}</div>
      </div>
      <p className="mt-2 text-sm text-slate-700">{stage.what}</p>
      {stage.steps && (
        <ol className="mt-2 flex flex-col gap-1 text-xs md:flex-row md:flex-wrap md:items-center">
          {stage.steps.map((st, i) => (
            <li key={st} className="flex flex-col md:flex-row md:items-center">
              <span className="rounded-md bg-orange-50 px-2 py-1 font-semibold text-orange-900 ring-1 ring-orange-200">
                {String.fromCharCode(97 + i)}. {st}
              </span>
              {i < stage.steps!.length - 1 && <Arrow className="md:px-0.5" />}
            </li>
          ))}
        </ol>
      )}
      {inputs.length > 0 && (
        <p className="mt-2 text-xs text-indigo-800">
          <span className="font-semibold">Fed by:</span> {inputs.map((i) => i.title).join(', ')}
        </p>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <span className="text-xs font-semibold text-slate-500">In the app:</span>
        {stage.links.map((l) => (
          <Link key={l.href} href={l.href} className="rounded-md bg-blue-50 px-2 py-1 text-xs font-semibold text-blue-700 ring-1 ring-blue-200 hover:bg-blue-100">
            {l.label}
          </Link>
        ))}
      </div>
      <details className="group mt-3 rounded-lg bg-slate-50 px-3 py-2">
        <summary className="cursor-pointer text-xs font-semibold text-slate-700">Main rules ({stage.rules.length})</summary>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-slate-700">
          {stage.rules.map((r) => <li key={r}>{r}</li>)}
        </ul>
      </details>
    </section>
  );
}

/** Step by step: one box per stage, top to bottom, with arrows between. */
export function FlowStepByStep() {
  return (
    <div className="flex flex-col gap-1">
      {STAGES.map((s, i) => (
        <div key={s.id} className="flex flex-col gap-1">
          <StageCard stage={s} n={i + 1} />
          {i < STAGES.length - 1 && <DownArrow />}
        </div>
      ))}
    </div>
  );
}
