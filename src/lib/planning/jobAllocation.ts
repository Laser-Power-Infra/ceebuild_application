// Job allocation per production card stage (Puja 07-12-2026): before the work starts Satya allocates each stage of a
// production card to In-house labour or a Contractor ("In-house alone is enough for the time being" – no named
// workers / teams). Contractor = party master, vendor type FAB_CONTRACTOR. Informational: release is never blocked.
// The production entry LabourPicker is pre-filled from the stage's allocation; an entry that differs is logged.
// Pure rules, tested in tests/jobAllocation.test.ts.

export const JOB_TO = ['INHOUSE', 'CONTRACTOR'] as const;
export type JobTo = (typeof JOB_TO)[number];

export interface JobAllocation {
  to: JobTo;
  /** Contractor party (FAB_CONTRACTOR) when to = CONTRACTOR. */
  contractorPartyId: number | null;
  contractorName?: string | null;
  setBy?: string | null;
  setAt?: string | null;
}

/** Card stage with its allocation (null = not set). */
export interface StageJob {
  opId: number;
  operation: string;
  job: JobAllocation | null;
}

export const JOB_NOT_SET = 'Job to: not set';
export const JOB_NOT_SET_UP = 'Job allocation is not set up on the server yet (migration 20261212090100_card_job_allocation).';

/** Value from a form / action: INHOUSE / CONTRACTOR, '' / NONE / CLEAR = clear; anything else = error. */
export function parseJobTo(v: unknown): JobTo | null {
  const s = String(v ?? '').trim().toUpperCase().replace(/[\s_-]+/g, '');
  if (s === 'INHOUSE') return 'INHOUSE';
  if (s === 'CONTRACTOR') return 'CONTRACTOR';
  if (s === '' || s === 'NONE' || s === 'CLEAR' || s === 'NOTSET') return null;
  throw new Error('Job to must be In-house or Contractor.');
}

/**
 * Allocation to store: INHOUSE = no contractor; CONTRACTOR = the chosen active contractor, else the only active one;
 * several and none chosen / none active = error. null = clear. Throws Error with the message to show.
 */
export function resolveJobAllocation(to: JobTo | null, chosen: number | null, contractors: { id: number; name: string }[]): { to: JobTo; contractorPartyId: number | null } | null {
  if (!to) return null;
  if (to === 'INHOUSE') return { to, contractorPartyId: null };
  if (chosen) {
    if (!contractors.some((c) => c.id === chosen)) throw new Error('The contractor chosen is not an active fabrication contractor.');
    return { to, contractorPartyId: chosen };
  }
  if (contractors.length === 1) return { to, contractorPartyId: contractors[0].id };
  if (!contractors.length) throw new Error('No active fabrication contractor in the party master (vendor type FAB_CONTRACTOR) – add one, or allocate In-house.');
  throw new Error('Choose the contractor the job is allocated to.');
}

/** Short text for screens / card print: "In-house", "Contractor – <name>", "not set". */
export function jobLabel(a: Pick<JobAllocation, 'to' | 'contractorName'> | null | undefined): string {
  if (!a) return 'not set';
  if (a.to === 'INHOUSE') return 'In-house';
  return a.contractorName ? `Contractor – ${a.contractorName}` : 'Contractor';
}

/** Allocation of a stage of the card (operation code), null = not set / not on the card. */
export function allocationForStage(stages: readonly StageJob[], operation: string): JobAllocation | null {
  const op = String(operation ?? '').toUpperCase();
  return stages.find((s) => s.operation.toUpperCase() === op)?.job ?? null;
}

const same = (a: JobAllocation | null, b: { to: JobTo; contractorPartyId: number | null } | null) =>
  (!a && !b) || (!!a && !!b && a.to === b.to && (a.contractorPartyId ?? null) === (b.contractorPartyId ?? null));

/** "All stages: …" shortcut: the stages whose allocation changes (unchanged ones are not written / logged). */
export function allStagesChanges(stages: readonly StageJob[], next: { to: JobTo; contractorPartyId: number | null } | null): StageJob[] {
  return stages.filter((s) => !same(s.job, next));
}

/** Card summary: stages set / total, and the one allocation when every stage has the same. */
export function cardJobSummary(stages: readonly StageJob[]): { set: number; total: number; allSame: JobAllocation | null; text: string } {
  const set = stages.filter((s) => s.job).length;
  const first = stages[0]?.job ?? null;
  const allSame = set === stages.length && first && stages.every((s) => same(s.job, first)) ? first : null;
  const text = !stages.length ? '' : allSame ? `Job to: ${jobLabel(allSame)} (all stages)` : set === 0 ? JOB_NOT_SET : `Job to: ${set}/${stages.length} stages set`;
  return { set, total: stages.length, allSame, text };
}

/** LabourPicker pre-fill from the stage's allocation; null = no allocation (keep the screen's own value). */
export function labourPrefill(a: JobAllocation | null | undefined): { labourBy: JobTo; contractorPartyId: string } | null {
  if (!a) return null;
  return { labourBy: a.to, contractorPartyId: a.to === 'CONTRACTOR' && a.contractorPartyId ? String(a.contractorPartyId) : '' };
}

/**
 * Production entry against a card stage vs its allocation: null = same, no allocation or labour not stated; else the
 * edit_logs note "Done by differs from card allocation (card: X, entry: Y)". A contractor entry differs from a
 * contractor allocation only when both name a contractor and they are different.
 */
export function labourDiffers(
  alloc: JobAllocation | null | undefined,
  entry: { labourBy: string | null; contractorPartyId: number | null; contractorName?: string | null },
): string | null {
  if (!alloc || (entry.labourBy !== 'INHOUSE' && entry.labourBy !== 'CONTRACTOR')) return null;
  const differs = alloc.to !== entry.labourBy || (alloc.to === 'CONTRACTOR' && !!alloc.contractorPartyId && !!entry.contractorPartyId && alloc.contractorPartyId !== entry.contractorPartyId);
  if (!differs) return null;
  const entryLabel = jobLabel({ to: entry.labourBy, contractorName: entry.contractorName ?? null });
  return `Done by differs from card allocation (card: ${jobLabel(alloc)}, entry: ${entryLabel})`;
}
