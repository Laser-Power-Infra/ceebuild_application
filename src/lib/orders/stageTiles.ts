/**
 * Stage tiles (Puja 05-12-2026: "stage wise evaluation times with % completion under each head and expected delivery
 * date mapped – tiles"). One tile per head – RM, Cutting / fabrication, Galvanising, Inspection, Dispatch – with
 * % complete (kg done / kg required), when it started, days taken so far, days still needed (the cockpit forecast) and
 * its expected end date; a last tile maps the expected delivery date against the due date. Pure.
 */
import type { ForecastStage } from '@/lib/cockpit/forecast';

export interface StageProgressInput {
  today: string;
  poDate: string | null;
  due: string | null;
  orderedKg: number;
  rmRequiredKg: number | null;
  rmReceivedKg: number;
  /** Work started without an app indent (legacy orders): RM counts as available. */
  rmTakenAsAvailable: boolean;
  cutKg: number;
  galvRequired: boolean;
  galvKg: number;
  inspRequired: boolean;
  inspKg: number;
  dispatchedKg: number;
  /** First / last activity date per stage (yyyy-mm-dd). */
  first: Partial<Record<TileStage, string | null>>;
  last: Partial<Record<TileStage, string | null>>;
  /** Cockpit forecast steps (only stages with a balance appear). */
  steps: { stage: ForecastStage; days: number; end: string; note: string }[];
  forecast: string | null;
}

export type TileStage = 'RM' | 'Production' | 'Galvanizing' | 'Inspection' | 'Dispatch';

export const TILE_LABEL: Record<TileStage, string> = {
  RM: 'RM received',
  Production: 'Cutting / fabrication',
  Galvanizing: 'Galvanising',
  Inspection: 'Inspection',
  Dispatch: 'Dispatch',
};

export interface StageTile {
  stage: TileStage;
  label: string;
  /** 0–100, null = not applicable / no weight known. */
  pct: number | null;
  doneKg: number;
  totalKg: number;
  /** DONE | IN PROGRESS | NOT STARTED | N/A */
  state: 'DONE' | 'IN_PROGRESS' | 'NOT_STARTED' | 'NA';
  started: string | null;
  /** Days from the first activity to today (or to the last activity when done). */
  daysTaken: number | null;
  /** Days the forecast still gives this stage. */
  daysLeft: number | null;
  /** Expected end of the stage (forecast), or the actual last date when done. */
  expectedEnd: string | null;
  basis: string | null;
  /** Expected end after the due date. */
  late: boolean;
}

export interface DeliveryTile {
  due: string | null;
  expected: string | null;
  /** expected − due (positive = late), null without a due date. */
  slipDays: number | null;
  tone: 'red' | 'amber' | 'green' | 'grey';
  /** Overall % (dispatched / ordered). */
  pct: number | null;
  /** Days from the PO date to today, and to the expected delivery. */
  daysSincePo: number | null;
  totalDays: number | null;
}

const DAY = 86400000;
const days = (a: string, b: string) => Math.round((Date.parse(`${b.slice(0, 10)}T00:00:00Z`) - Date.parse(`${a.slice(0, 10)}T00:00:00Z`)) / DAY);
const pctOf = (done: number, total: number) => (total > 0.5 ? Math.max(0, Math.min(100, Math.round((done / total) * 100))) : null);

export function stageTiles(x: StageProgressInput, amberDays = 3): { tiles: StageTile[]; delivery: DeliveryTile } {
  const ordered = Math.max(0, x.orderedKg);
  const stepOf = (s: TileStage) => x.steps.find((st) => st.stage === s) ?? null;
  const rmTotal = x.rmRequiredKg && x.rmRequiredKg > 0 ? x.rmRequiredKg : ordered;
  const defs: { stage: TileStage; done: number; total: number; applicable: boolean }[] = [
    { stage: 'RM', done: x.rmTakenAsAvailable && !x.rmRequiredKg ? rmTotal : Math.min(x.rmReceivedKg, rmTotal), total: rmTotal, applicable: true },
    { stage: 'Production', done: Math.min(ordered, Math.max(x.cutKg, x.dispatchedKg)), total: ordered, applicable: true },
    { stage: 'Galvanizing', done: Math.min(ordered, Math.max(x.galvKg, x.dispatchedKg)), total: ordered, applicable: x.galvRequired },
    { stage: 'Inspection', done: Math.min(ordered, Math.max(x.inspKg, x.dispatchedKg)), total: ordered, applicable: x.inspRequired },
    { stage: 'Dispatch', done: Math.min(ordered, x.dispatchedKg), total: ordered, applicable: true },
  ];
  const tiles: StageTile[] = defs.map((d) => {
    const label = TILE_LABEL[d.stage];
    if (!d.applicable) return { stage: d.stage, label, pct: null, doneKg: 0, totalKg: 0, state: 'NA', started: null, daysTaken: null, daysLeft: null, expectedEnd: null, basis: d.stage === 'Galvanizing' ? 'Not galvanised (black / painted)' : 'No client inspection', late: false };
    const pct = pctOf(d.done, d.total);
    const step = stepOf(d.stage);
    const started = x.first[d.stage] ?? null;
    const last = x.last[d.stage] ?? null;
    const done = pct === 100 || (!step && (pct ?? 0) > 0);
    const state: StageTile['state'] = done ? 'DONE' : (pct ?? 0) > 0 || started ? 'IN_PROGRESS' : 'NOT_STARTED';
    const expectedEnd = done ? last : (step?.end ?? null);
    return {
      stage: d.stage,
      label,
      pct,
      doneKg: Math.round(d.done),
      totalKg: Math.round(d.total),
      state,
      started,
      daysTaken: started ? Math.max(0, days(started, done && last ? last : x.today)) : null,
      daysLeft: done ? 0 : step ? step.days : null,
      expectedEnd,
      basis: done ? 'Completed' : (step?.note ?? null),
      late: !!(x.due && expectedEnd && expectedEnd > x.due && !done),
    };
  });
  const expected = x.forecast;
  const slip = x.due && expected ? days(x.due, expected) : null;
  return {
    tiles,
    delivery: {
      due: x.due,
      expected,
      slipDays: slip,
      tone: slip === null ? 'grey' : slip > 0 ? 'red' : slip >= -amberDays ? 'amber' : 'green',
      pct: pctOf(Math.min(ordered, x.dispatchedKg), ordered),
      daysSincePo: x.poDate ? Math.max(0, days(x.poDate, x.today)) : null,
      totalDays: x.poDate && expected ? Math.max(0, days(x.poDate, expected)) : null,
    },
  };
}
