import { STAGES } from '@/lib/workflow/stages';
import { FlowAtAGlance, FlowStepByStep, RoleLegend } from '@/modules/workflow/ui/FlowDiagram';

export const metadata = { title: 'How Ceebuild works · Ceebuild' };

/** Work flow of the Ceebuild system and where each step is in the app (Puja 06-12-2026). No data, no money. */
export default function Page() {
  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-col gap-1">
        <h1 className="text-xl font-bold text-slate-900">How Ceebuild works</h1>
        <p className="text-sm text-slate-600">
          The complete work flow from enquiry to collection in {STAGES.length} steps, who does each step and the page in the app where it is done. Tap a box to
          jump to its details; open &quot;Main rules&quot; to see the rules the app checks at that step.
        </p>
        <RoleLegend />
      </header>

      <section className="flex flex-col gap-2 rounded-xl border border-slate-200 bg-slate-50 p-4">
        <h2 className="text-sm font-bold uppercase tracking-wide text-slate-500">The flow at a glance</h2>
        <FlowAtAGlance />
        <p className="text-xs text-slate-500">
          Dashed boxes are data coming in from outside the main line. Every change to business data is written to the change log; rule breaks wait in Approvals and
          open work shows on Today / My tasks.
        </p>
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="text-sm font-bold uppercase tracking-wide text-slate-500">Step by step</h2>
        <FlowStepByStep />
      </section>
    </div>
  );
}
