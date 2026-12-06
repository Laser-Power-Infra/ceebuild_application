// Satya's Production tab (spec 7A): stage pipeline, "Plan a stage" (same flow for every stage), machines
// today (plan vs made), Phase 1 capacity bars and the contractor running bill. Pure, tests in
// tests/satyaApp.test.ts.

export const PIPELINE_STAGES = [
  { key: 'CUTTING', label: 'Cutting', ops: ['CROPPING', 'SHEARING'], machine: true },
  { key: 'HOLING', label: 'Holing', ops: ['PUNCHING', 'DRILLING'], machine: true },
  { key: 'BENDING', label: 'Bending', ops: ['NOTCHING', 'BENDING'], machine: true },
  { key: 'WELDING', label: 'Welding', ops: ['WELDING'], machine: true },
  { key: 'ANNEALING', label: 'Annealing', ops: ['ANNEALING'], machine: true },
  { key: 'MARKING', label: 'Marking / numbering', ops: ['NUMBERING'], machine: true },
  { key: 'STAGE_INSPECTION', label: 'Stage inspection', ops: [], machine: false },
  { key: 'GALVANISING', label: 'Galvanising', ops: [], machine: false },
  { key: 'POST_GALV', label: 'Post-galvanising', ops: [], machine: false },
  { key: 'READY', label: 'Ready', ops: [], machine: false },
] as const;
export type PipelineStage = (typeof PIPELINE_STAGES)[number]['key'];
/** Stages Satya can plan (Ready is the end of the line). */
export const PLANNABLE_STAGES: PipelineStage[] = ['CUTTING', 'HOLING', 'BENDING', 'WELDING', 'ANNEALING', 'MARKING', 'STAGE_INSPECTION', 'GALVANISING', 'POST_GALV'];
export const isPipelineStage = (v: unknown): v is PipelineStage => PIPELINE_STAGES.some((s) => s.key === v);
export const stageDef = (k: PipelineStage) => PIPELINE_STAGES.find((s) => s.key === k)!;

/** Pipeline stage of a shop operation (null = not a pipeline stage, e.g. threading outside). */
export function stageOfOperation(op: string): PipelineStage | null {
  for (const s of PIPELINE_STAGES) if ((s.ops as readonly string[]).includes(op)) return s.key;
  return null;
}

/** Machines offered for a stage: active machines whose operation (or process list) belongs to it. */
export function machinesForStage<M extends { operation: string; processes?: string[]; active?: boolean }>(stage: PipelineStage, machines: M[]): M[] {
  const ops = stageDef(stage).ops as readonly string[];
  if (!ops.length) return [];
  return machines.filter((m) => m.active !== false && (ops.includes(m.operation) || (m.processes ?? []).some((p) => ops.includes(p.toUpperCase()))));
}

// ------------------------------------------------------------------ card checks

export type OperatorKind = 'INHOUSE' | 'CONTRACTOR';

export interface CardDraft {
  stage: PipelineStage;
  machineId: number | null;
  operatorKind: string;
  operatorName: string;
  contractorPartyId: number | null;
  lines: { pcs: number; ready: number }[];
}

/** Problems that stop a card (Phase 1: no card without machine and operator). Empty = ok. */
export function cardProblems(d: CardDraft): string[] {
  const out: string[] = [];
  if (!PLANNABLE_STAGES.includes(d.stage)) out.push('Choose a stage to plan.');
  if (stageDef(d.stage)?.machine && !d.machineId) out.push('Choose the machine – no card without a machine.');
  if (d.operatorKind !== 'INHOUSE' && d.operatorKind !== 'CONTRACTOR') out.push('Choose the operator: in-house or contractor.');
  if (!d.operatorName.trim()) out.push('Name the operator – no card without an operator.');
  if (d.operatorKind === 'CONTRACTOR' && !d.contractorPartyId) out.push('Pick the contractor from the contractor master.');
  if (!d.lines.length) out.push('Tick at least one line.');
  for (const [i, l] of d.lines.entries()) {
    if (!Number.isInteger(l.pcs) || l.pcs <= 0) out.push(`Line ${i + 1}: pieces must be a whole number above 0.`);
    else if (l.pcs > l.ready) out.push(`Line ${i + 1}: only ${l.ready} piece(s) are ready for this stage.`);
  }
  return out;
}

// ------------------------------------------------------------------ machines today / capacity

export type Level = 'green' | 'amber' | 'red' | 'grey';

/** Plan vs made: red below the behind-plan % (70 % default). */
export function machineToday(plannedKg: number, madeKg: number, behindPct: number): { pct: number | null; level: Level } {
  if (!(plannedKg > 0)) return { pct: null, level: 'grey' };
  const pct = Math.round((madeKg / plannedKg) * 1000) / 10;
  return { pct, level: pct < behindPct ? 'red' : 'green' };
}

/** Phase 1 capacity bar: load / capacity, amber above 85 %, red above 100 % (settings). */
export function capacityLevel(loadKg: number, capacityKg: number | null, s: { amberPct: number; redPct: number }): { pct: number | null; level: Level } {
  if (capacityKg === null || !(capacityKg > 0)) return { pct: null, level: 'grey' };
  const pct = Math.round((loadKg / capacityKg) * 1000) / 10;
  return { pct, level: pct > s.redPct ? 'red' : pct > s.amberPct ? 'amber' : 'green' };
}

/**
 * Machine capacity in kg per day from the machine master (capacity qty + unit): "kg/shift" x shifts,
 * "kg/day" as is, "MT/..." x 1000. Any other unit = not known (bar grey, "capacity not set").
 */
export function capacityKgPerDay(m: { capacityQty: number | null; capacityUnit: string | null; shiftsPerDay: number }): number | null {
  if (m.capacityQty === null || !(m.capacityQty > 0) || !m.capacityUnit) return null;
  const u = m.capacityUnit.toLowerCase().replace(/\s+/g, '');
  const factor = /^mt|tonne|ton\b/.test(u) ? 1000 : /^kg/.test(u) ? 1 : null;
  if (factor === null) return null;
  const perShift = /shift/.test(u);
  const perHour = /hour|hr/.test(u);
  if (perHour) return null;
  return m.capacityQty * factor * (perShift ? Math.max(1, m.shiftsPerDay) : 1);
}

// ------------------------------------------------------------------ contractor running bill

/** Contractor running bill: recorded kg x fixed Rs/kg (rate snapshot on the card). */
export function runningBill(entries: { kg: number | null; rate: number | null }[]): { kg: number; amountRs: number | null; unpricedKg: number } {
  let kg = 0;
  let amt = 0;
  let unpriced = 0;
  for (const e of entries) {
    const k = e.kg ?? 0;
    kg += k;
    if (e.rate === null) unpriced += k;
    else amt += k * e.rate;
  }
  return { kg: Math.round(kg * 1000) / 1000, amountRs: kg - unpriced > 0 ? Math.round(amt * 100) / 100 : null, unpricedKg: Math.round(unpriced * 1000) / 1000 };
}

/** Next stage card number SC-yymmdd-n. */
export const stageCardNo = (date: string, n: number) => `SC-${date.slice(2, 4)}${date.slice(5, 7)}${date.slice(8, 10)}-${n}`;
