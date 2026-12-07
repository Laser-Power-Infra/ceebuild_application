'use client';

import { cardJobSummary, jobLabel, type JobAllocation } from '@/lib/planning/jobAllocation';
import type { CardView } from '../dailyPlanTypes';

// Job allocation per production card stage (Puja 07-12-2026): "Job to: In-house / Contractor ▾" per stage + the
// one-click "All stages" shortcut. Informational – an empty allocation shows amber "Job to: not set", never blocks
// the release. Editable by Admin and Satya (Production, drawing editor) until the card is closed.

export type CardJobContext = { canEdit: boolean; setUp: boolean; contractors: { id: number; name: string }[] };
export type SetCardJob = (cardId: number, opId: number | null, to: string, contractorPartyId: number | null, what: string) => void;

const valueOf = (j: JobAllocation | null) => (!j ? '' : j.to === 'INHOUSE' ? 'INHOUSE' : `C:${j.contractorPartyId ?? ''}`);
const parse = (v: string): { to: string; contractorPartyId: number | null } => (v.startsWith('C:') ? { to: 'CONTRACTOR', contractorPartyId: Number(v.slice(2)) || null } : { to: v, contractorPartyId: null });

function Options({ ctx, unset }: { ctx: CardJobContext; unset: string }) {
  return (
    <>
      <option value="">{unset}</option>
      <option value="INHOUSE">In-house</option>
      {ctx.contractors.length ? ctx.contractors.map((c) => <option key={c.id} value={`C:${c.id}`}>Contractor – {c.name}</option>) : <option value="C:" disabled>Contractor (none active in party master)</option>}
    </>
  );
}

/** "Job to" of one stage: a select when editable, else the label (amber when not set). */
export function StageJob({ card, op, ctx, editable, busy, onSet }: { card: CardView; op: CardView['ops'][number]; ctx: CardJobContext | null; editable: boolean; busy: boolean; onSet: SetCardJob }) {
  if (!card.jobSetUp) return null;
  if (editable && ctx) {
    return (
      <label className={`ml-1 inline-flex items-center gap-1 ${op.job ? '' : 'text-amber-800'}`}>
        Job to:
        <select className={`rounded border px-1 ${op.job ? '' : 'border-amber-400 bg-amber-50'}`} disabled={busy} value={valueOf(op.job)} title={op.job?.setBy ? `set by ${op.job.setBy}${op.job.setAt ? ` ${new Date(op.job.setAt).toLocaleString('en-IN')}` : ''}` : 'Allocate before the work starts'}
          onChange={(e) => {
            const p = parse(e.target.value);
            onSet(card.id, op.id, p.to, p.contractorPartyId, `${card.cardNo} ${op.opLabel}`);
          }}
        >
          <Options ctx={ctx} unset="not set" />
        </select>
      </label>
    );
  }
  return op.job ? <span className="ml-1">· Job to: <b>{jobLabel(op.job)}</b></span> : <span className="ml-1 rounded bg-amber-50 px-1 text-amber-800">Job to: not set</span>;
}

/** Card line: summary ("Job to: In-house (all stages)" / "2/3 stages set" / amber "not set") + the All stages shortcut. */
export function CardJobBar({ card, ctx, editable, busy, onSet }: { card: CardView; ctx: CardJobContext | null; editable: boolean; busy: boolean; onSet: SetCardJob }) {
  if (!card.ops.length) return null;
  if (!card.jobSetUp) return <span className="rounded bg-slate-100 px-2 py-0.5 text-xs text-slate-500">Job allocation not set up on the server yet</span>;
  const s = cardJobSummary(card.ops.map((o) => ({ opId: o.id, operation: o.operation, job: o.job })));
  return (
    <span className="inline-flex flex-wrap items-center gap-1 text-xs">
      <span className={`rounded px-2 py-0.5 ${s.set < s.total ? 'bg-amber-50 text-amber-800' : 'bg-blue-50 text-blue-800'}`}>{s.text}</span>
      {editable && ctx && (
        <>
          <button type="button" className="rounded border border-slate-300 bg-white px-2 py-0.5 font-semibold" disabled={busy} onClick={() => onSet(card.id, null, 'INHOUSE', null, `${card.cardNo} all stages`)}>
            All stages: In-house
          </button>
          <select className="rounded border border-slate-300 bg-white px-1 py-0.5" disabled={busy || !ctx.contractors.length} value=""
            onChange={(e) => {
              if (!e.target.value) return;
              const p = parse(e.target.value);
              onSet(card.id, null, p.to, p.contractorPartyId, `${card.cardNo} all stages`);
            }}
          >
            <option value="">All stages: Contractor…</option>
            {ctx.contractors.map((c) => <option key={c.id} value={`C:${c.id}`}>{c.name}</option>)}
          </select>
        </>
      )}
    </span>
  );
}
