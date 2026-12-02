/**
 * Master production plan (spec 7C, Puja 01-12-2026): order-wise, priority set by Puja, plus the
 * combined capacity load by process / week and costed bottleneck options. Pure module.
 *
 * Load: each order's balance kg per process is spread evenly over the weeks from now to its due week
 * (late / no due date = this week); load vs capacity per process-week = overload; for each overload the
 * options overtime / extra shift / outsourcing are costed from exec_settings (pending inputs).
 */

export const PROCESSES = ['CUTTING', 'PUNCHING', 'NOTCHING', 'BENDING', 'WELDING'] as const;
export type Process = (typeof PROCESSES)[number];
export const PROCESS_LABEL: Record<Process, string> = { CUTTING: 'Cutting', PUNCHING: 'Punching / drilling', NOTCHING: 'Notching', BENDING: 'Bending', WELDING: 'Welding' };

/** Machine operation (machines.operation / processes) -> process of the plan. */
export function processOfOperation(op: string): Process | null {
  const o = op.toUpperCase();
  if (/CROP|SHEAR|CUT|SAW/.test(o)) return 'CUTTING';
  if (/PUNCH|DRILL/.test(o)) return 'PUNCHING';
  if (/NOTCH/.test(o)) return 'NOTCHING';
  if (/BEND|PRESS/.test(o)) return 'BENDING';
  if (/WELD/.test(o)) return 'WELDING';
  return null;
}

export interface PlanOrder {
  orderId: number;
  po: string;
  client: string | null;
  rank: number;
  dueDate: string | null;
  balanceKg: number;
  /** Share (0..1) of the balance kg that passes each process; cutting is always 1. */
  shares: Partial<Record<Process, number>>;
}

export interface WeekCell {
  loadKg: number;
  capacityKg: number;
  overKg: number;
}

export interface LoadResult {
  weeks: string[];
  cells: Record<Process, WeekCell[]>;
  perOrder: { orderId: number; weeksSpread: number; byProcessKg: Partial<Record<Process, number>> }[];
}

const DAY = 86_400_000;
const t = (d: string) => Date.parse(`${d.slice(0, 10)}T00:00:00Z`);
const ymd = (ms: number) => new Date(ms).toISOString().slice(0, 10);
/** Monday of the week of `d`. */
export function weekStart(d: string): string {
  const ms = t(d);
  const dow = (new Date(ms).getUTCDay() + 6) % 7;
  return ymd(ms - dow * DAY);
}

/** Order the plan: Puja's rank first (1 = top), then due date, then PO. */
export function sortPlan<T extends { rank: number | null; dueDate: string | null; po: string }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => (a.rank ?? 9999) - (b.rank ?? 9999) || (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999') || a.po.localeCompare(b.po));
}

export function capacityLoad(orders: PlanOrder[], capacityKgDay: Record<Process, number>, today: string, weeks: number, workDaysPerWeek: number): LoadResult {
  const w0 = weekStart(today);
  const weekList = Array.from({ length: weeks }, (_, i) => ymd(t(w0) + i * 7 * DAY));
  const cells = Object.fromEntries(
    PROCESSES.map((p) => [p, weekList.map(() => ({ loadKg: 0, capacityKg: Math.round((capacityKgDay[p] ?? 0) * workDaysPerWeek), overKg: 0 }))]),
  ) as Record<Process, WeekCell[]>;
  const perOrder: LoadResult['perOrder'] = [];
  for (const o of orders) {
    if (!(o.balanceKg > 0)) continue;
    const dueIdx = o.dueDate ? Math.floor((t(weekStart(o.dueDate)) - t(w0)) / (7 * DAY)) : 0;
    const span = Math.min(weeks, Math.max(1, dueIdx + 1));
    const byProcessKg: Partial<Record<Process, number>> = {};
    for (const p of PROCESSES) {
      const share = p === 'CUTTING' ? 1 : (o.shares[p] ?? 0);
      const kg = o.balanceKg * share;
      if (!(kg > 0)) continue;
      byProcessKg[p] = Math.round(kg);
      for (let i = 0; i < span; i++) cells[p][i].loadKg += kg / span;
    }
    perOrder.push({ orderId: o.orderId, weeksSpread: span, byProcessKg });
  }
  for (const p of PROCESSES)
    for (const c of cells[p]) {
      c.loadKg = Math.round(c.loadKg);
      c.overKg = Math.max(0, c.loadKg - c.capacityKg);
    }
  return { weeks: weekList, cells, perOrder };
}

export interface BottleneckCosts {
  overtimeHoursDay: number;
  overtimeCostHour: number;
  shiftHours: number;
  extraShiftCost: number;
  outsourceCostKg: number;
  workDaysPerWeek: number;
}

export interface BottleneckOption {
  kind: 'OVERTIME' | 'EXTRA_SHIFT' | 'OUTSOURCE';
  label: string;
  feasible: boolean;
  costRs: number;
  detail: string;
  cheapest?: boolean;
}

/** Costed options to clear `overKg` of one process in one week. */
export function bottleneckOptions(overKg: number, capacityKgDay: number, c: BottleneckCosts): BottleneckOption[] {
  if (!(overKg > 0) || !(capacityKgDay > 0)) return [];
  const perHour = capacityKgDay / Math.max(1, c.shiftHours);
  const hours = Math.ceil(overKg / perHour);
  const maxOtHours = c.overtimeHoursDay * c.workDaysPerWeek;
  const shifts = Math.ceil(overKg / capacityKgDay);
  const opts: BottleneckOption[] = [
    { kind: 'OVERTIME', label: 'Overtime', feasible: hours <= maxOtHours, costRs: Math.round(hours * c.overtimeCostHour), detail: `${hours} h (max ${maxOtHours} h/week)` },
    { kind: 'EXTRA_SHIFT', label: 'Extra shift', feasible: shifts <= c.workDaysPerWeek, costRs: Math.round(shifts * c.extraShiftCost), detail: `${shifts} shift(s)` },
    { kind: 'OUTSOURCE', label: 'Outsource', feasible: true, costRs: Math.round(overKg * c.outsourceCostKg), detail: `${Math.round(overKg)} kg @ Rs ${c.outsourceCostKg}/kg` },
  ];
  const best = opts.filter((o) => o.feasible).sort((a, b) => a.costRs - b.costRs)[0];
  if (best) best.cheapest = true;
  return opts;
}

/** Share of kg per process from per-mark routing counts (holes / notches / bends / welds > 0). */
export function processShares(marks: { kg: number; holes: number; notches: number; bends: number; welds: number }[]): Partial<Record<Process, number>> {
  const total = marks.reduce((s, m) => s + Math.max(0, m.kg), 0);
  if (!(total > 0)) return {};
  const share = (f: (m: (typeof marks)[number]) => boolean) => Math.round((marks.filter(f).reduce((s, m) => s + Math.max(0, m.kg), 0) / total) * 1000) / 1000;
  return { PUNCHING: share((m) => m.holes > 0), NOTCHING: share((m) => m.notches > 0), BENDING: share((m) => m.bends > 0), WELDING: share((m) => m.welds > 0) };
}
