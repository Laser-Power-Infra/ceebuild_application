/**
 * Home cockpit (Puja 01-12-2026, msg 12): forecast completion date of an open order / delivery lot
 * and the stage that delays it. Pure functions (no DB) - unit tested in tests/cockpitForecast.test.ts.
 *
 * forecast = today
 *   + RM still to be received      -> the supplier's promised date (else today + default RM lead days)
 *   + cutting / fabrication          -> balance kg / actual average daily output (working days)
 *   + galvanising turnaround         -> average of past lots (else the default days), galvanised orders only
 *   + inspection                     -> N working days' notice + the visit
 *   + dispatch                       -> dispatch days
 * Stages run one after the other; a stage with no balance adds nothing.
 */

export type ForecastStage = 'RM' | 'Production' | 'Galvanizing' | 'Inspection' | 'Dispatch';
export type RiskStatus = 'red' | 'amber' | 'green' | 'grey';

export interface ForecastSettings {
  /** Days RM takes when no supplier promised date is known (no PO / indent yet). */
  rmDefaultDays: number;
  /** Fallback daily output (kg/day) when there are no production entries to average. */
  defaultDailyKg: number;
  /** Fallback galvanising turnaround (calendar days) when there are no past lots. */
  galvDefaultDays: number;
  /** Inspection call notice (working days). */
  inspectionNoticeWd: number;
  /** Inspection visit (working days). */
  inspectionVisitDays: number;
  /** Packing / loading / dispatch (working days). */
  dispatchDays: number;
  /** Amber when the forecast is within this many days of the due date. */
  amberDays: number;
  /** Working days per week (6 = Sunday off, 5 = Saturday and Sunday off). */
  workDaysPerWeek: number;
}

export const DEFAULT_FORECAST_SETTINGS: ForecastSettings = {
  rmDefaultDays: 15,
  defaultDailyKg: 5000,
  galvDefaultDays: 7,
  inspectionNoticeWd: 3,
  inspectionVisitDays: 1,
  dispatchDays: 1,
  amberDays: 3,
  workDaysPerWeek: 6,
};

export interface ForecastInput {
  /** Delivery due (PO / DI), yyyy-mm-dd; null = no due date known. */
  dueDate: string | null;
  /** RM still to be received (kg). */
  rmPendingKg: number;
  /** Supplier's promised date for the pending RM (yyyy-mm-dd), if known. */
  rmPromisedDate: string | null;
  /** Rolling plan (Puja 08-12-2026): the step note when the RM date comes from the mill plan (RM expected / earliest start). */
  rmNote?: string | null;
  /** Balance kg still to cut / fabricate. */
  fabBalanceKg: number;
  /** Actual average daily output (kg/day) from production entries; null/0 = use the default. */
  avgDailyKg: number | null;
  /** True when the order is galvanised (finish HDG) and kg remain to galvanise. */
  galvRequired: boolean;
  /** Balance kg still to galvanise. */
  galvBalanceKg: number;
  /** Average galvanising turnaround of past lots (days); null = use the default. */
  galvTurnaroundDays: number | null;
  /** Balance kg still to be inspected (client / third-party inspection). */
  inspectionBalanceKg: number;
  /** Balance kg still to dispatch. */
  dispatchBalanceKg: number;
}

export interface StageStep {
  stage: ForecastStage;
  /** Days this stage adds (calendar days between its start and end). */
  days: number;
  end: string;
  note: string;
}

export interface ForecastResult {
  forecastDate: string;
  /** forecast - due in calendar days (positive = late); null without a due date. */
  slipDays: number | null;
  status: RiskStatus;
  /** The stage adding the most days (named when red / amber). */
  delayingStage: ForecastStage | null;
  steps: StageStep[];
}

/**
 * Balance kg still to cut / fabricate: ordered − the higher of cut kg, dispatched kg (app / Tally) and – for an order with
 * a mark-wise supply record – kg made per mark (max(cut, supplied) × unit kg, rule 235 extended 11-12-2026: supplied
 * marks are never planned again, short-supply marks stay open). `madeKg` null / absent = as before.
 */
export function fabBalanceKgOf(orderedKg: number, cutKg: number, dispKg: number, madeKg?: number | null): number {
  return Math.max(0, orderedKg - Math.max(cutKg, dispKg, Number(madeKg) || 0));
}

const DAY = 86400000;
const toDate = (s: string) => new Date(`${s.slice(0, 10)}T00:00:00Z`);
export const ymd = (d: Date) => d.toISOString().slice(0, 10);
export const addDays = (s: string, n: number) => ymd(new Date(toDate(s).getTime() + n * DAY));
export const daysBetween = (from: string, to: string) => Math.round((toDate(to).getTime() - toDate(from).getTime()) / DAY);

function isWorkingDay(d: Date, workDaysPerWeek: number) {
  const dow = d.getUTCDay(); // 0 Sunday
  if (dow === 0) return false;
  if (workDaysPerWeek <= 5 && dow === 6) return false;
  return true;
}

/** Date `n` working days after `from` (n <= 0 returns `from`). */
export function addWorkingDays(from: string, n: number, workDaysPerWeek = 6): string {
  let d = toDate(from);
  let left = Math.ceil(n);
  while (left > 0) {
    d = new Date(d.getTime() + DAY);
    if (isWorkingDay(d, workDaysPerWeek)) left--;
  }
  return ymd(d);
}

/** Working days after `from` up to and including `to` (0 when to <= from). */
export function workingDaysBetween(from: string, to: string, workDaysPerWeek = 6): number {
  let d = toDate(from);
  const end = toDate(to);
  let n = 0;
  while (d < end) {
    d = new Date(d.getTime() + DAY);
    if (isWorkingDay(d, workDaysPerWeek)) n++;
  }
  return n;
}

const max = (a: string, b: string) => (a > b ? a : b);
const kg = (n: number) => `${(n / 1000).toFixed(1)} MT`;

export function forecastCompletion(input: ForecastInput, today: string, cfg: ForecastSettings = DEFAULT_FORECAST_SETTINGS): ForecastResult {
  const wd = cfg.workDaysPerWeek;
  const steps: StageStep[] = [];
  let cur = today;
  const push = (stage: ForecastStage, end: string, note: string) => {
    const e = max(end, cur);
    steps.push({ stage, days: daysBetween(cur, e), end: e, note });
    cur = e;
  };

  // 1. RM
  if (input.rmPendingKg > 0.5) {
    const promised = input.rmPromisedDate;
    push('RM', promised ? max(promised, today) : addDays(today, cfg.rmDefaultDays), promised ? (input.rmNote ? `${kg(input.rmPendingKg)} ${input.rmNote}` : `${kg(input.rmPendingKg)} RM promised ${promised}`) : `${kg(input.rmPendingKg)} RM pending, no promised date (default ${cfg.rmDefaultDays} d)`);
  }
  // 2. Cutting / fabrication of the balance kg
  if (input.fabBalanceKg > 0.5) {
    const rate = input.avgDailyKg && input.avgDailyKg > 0 ? input.avgDailyKg : cfg.defaultDailyKg;
    const days = Math.max(1, Math.ceil(input.fabBalanceKg / rate));
    push('Production', addWorkingDays(cur, days, wd), `${kg(input.fabBalanceKg)} at ${Math.round(rate)} kg/day${input.avgDailyKg ? '' : ' (default)'} = ${days} working day(s)`);
  }
  // 3. Galvanising
  if (input.galvRequired && input.galvBalanceKg > 0.5) {
    const days = Math.max(0, Math.ceil(input.galvTurnaroundDays ?? cfg.galvDefaultDays));
    push('Galvanizing', addDays(cur, days), `${days} d turnaround${input.galvTurnaroundDays == null ? ' (default)' : ' (avg of past lots)'}`);
  }
  // 4. Inspection
  if (input.inspectionBalanceKg > 0.5) {
    const days = cfg.inspectionNoticeWd + cfg.inspectionVisitDays;
    push('Inspection', addWorkingDays(cur, days, wd), `${cfg.inspectionNoticeWd} working days' notice + ${cfg.inspectionVisitDays} d visit`);
  }
  // 5. Dispatch
  if (input.dispatchBalanceKg > 0.5) push('Dispatch', addWorkingDays(cur, cfg.dispatchDays, wd), `${cfg.dispatchDays} working day(s)`);

  const forecastDate = cur;
  const slipDays = input.dueDate ? daysBetween(input.dueDate, forecastDate) : null;
  const status: RiskStatus = slipDays === null ? 'grey' : slipDays > 0 ? 'red' : slipDays >= -cfg.amberDays ? 'amber' : 'green';
  let delayingStage: ForecastStage | null = null;
  if (status === 'red' || status === 'amber') {
    let best = -1;
    for (const s of steps) if (s.days > best) ((best = s.days), (delayingStage = s.stage));
  }
  return { forecastDate, slipDays, status, delayingStage, steps };
}

/** Action raised in "Actions to be taken" for a red delivery. */
export function riskAction(stage: ForecastStage | null): string {
  switch (stage) {
    case 'RM':
      return 'Expedite RM';
    case 'Production':
      return 'Add capacity / re-plan production';
    case 'Galvanizing':
      return 'Expedite galvanizer';
    case 'Inspection':
      return 'Arrange inspection';
    default:
      return 'Inform client of revised date';
  }
}

/** Follow-up flag: no response within N working days of the last follow-up (or of sending). */
export function followUpOverdue(sentOn: string | null, lastFollowUp: string | null, today: string, limitWd = 2, workDaysPerWeek = 6): boolean {
  const base = lastFollowUp ?? sentOn;
  if (!base) return false;
  return workingDaysBetween(base, today, workDaysPerWeek) > limitWd;
}

/** Due-date colour of an action: red = overdue, amber = due within N days, grey otherwise. */
export function dueTone(due: string | null, today: string, amberDays = 2): 'red' | 'amber' | 'grey' {
  if (!due) return 'grey';
  const d = daysBetween(today, due);
  return d < 0 ? 'red' : d <= amberDays ? 'amber' : 'grey';
}
