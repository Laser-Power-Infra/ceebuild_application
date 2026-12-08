// Rolling, delivery & unloading plan (Puja 08-12-2026). Pure: dates and flags of one plan row.
// Purchase enters the mill's expected rolling of placed RM orders (supplier + section): rolling date -> expected
// dispatch (rolling + ROLL_DISPATCH_DAYS) -> expected arrival at our factory (rolling + the supplier's transit days,
// else ROLL_TRANSIT_DAYS) -> unloading (default = arrival). Every date stays editable. Earliest production start =
// arrival + 1 day. A rolling date passed with no inward = "Rolling delayed": amber, red ROLL_DELAY_RED_DAYS after.
// Values come from exec_settings / the vendor master, never constants (tests/rolling.test.ts).

export interface RollingDefaults {
  /** Supplier master transit days (rolling -> arrival); null = setting. */
  supplierTransitDays: number | null;
  transitDays: number;
  dispatchDays: number;
}

export type RollingStatus = 'PLANNED' | 'RECEIVED' | 'CANCELLED';
export type RollingFlag = 'ON_PLAN' | 'DELAYED_AMBER' | 'DELAYED_RED' | 'RECEIVED' | 'CANCELLED';

const isYmd = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));

export function addDays(ymd: string, n: number): string {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + Math.round(n));
  return d.toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** Default dispatch / arrival / unloading dates of a rolling date. */
export function rollingDates(rolling: string, d: RollingDefaults): { dispatch: string; arrival: string; unloading: string; transitDays: number } {
  if (!isYmd(rolling)) throw new Error('Rolling date is not a date.');
  const transit = d.supplierTransitDays != null && d.supplierTransitDays >= 0 ? d.supplierTransitDays : d.transitDays;
  const arrival = addDays(rolling, transit);
  return { dispatch: addDays(rolling, d.dispatchDays), arrival, unloading: arrival, transitDays: transit };
}

/** Typed dates checked against each other: dispatch and arrival never before rolling, unloading never before arrival. */
export function datesProblem(x: { rolling: string; dispatch?: string | null; arrival: string; unloading?: string | null }): string | null {
  if (!isYmd(x.rolling)) return 'Enter the rolling date.';
  if (!isYmd(x.arrival)) return 'Enter the expected arrival date.';
  if (x.dispatch && !isYmd(x.dispatch)) return 'The dispatch date is not a date.';
  if (x.unloading && !isYmd(x.unloading)) return 'The unloading date is not a date.';
  if (x.dispatch && x.dispatch < x.rolling) return 'Dispatch cannot be before rolling.';
  if (x.arrival < x.rolling) return 'Arrival cannot be before rolling.';
  if (x.dispatch && x.arrival < x.dispatch) return 'Arrival cannot be before dispatch.';
  if (x.unloading && x.unloading < x.arrival) return 'Unloading cannot be before arrival.';
  return null;
}

/** Earliest production start for lines waiting on this RM: the day after arrival (unloading when later). */
export const earliestStart = (arrival: string, unloading?: string | null) => addDays(unloading && unloading > arrival ? unloading : arrival, 1);

/** Row flag on `today`: a planned row whose rolling date has passed with no inward is delayed (amber, red after redDays). */
export function rollingFlag(r: { status: RollingStatus; rolling: string }, today: string, redDays: number): RollingFlag {
  if (r.status === 'RECEIVED') return 'RECEIVED';
  if (r.status === 'CANCELLED') return 'CANCELLED';
  const late = daysBetween(r.rolling, today);
  if (late <= 0) return 'ON_PLAN';
  return late > redDays ? 'DELAYED_RED' : 'DELAYED_AMBER';
}

export const FLAG_TEXT: Record<RollingFlag, string> = {
  ON_PLAN: 'On plan',
  DELAYED_AMBER: 'Rolling delayed',
  DELAYED_RED: 'Rolling delayed',
  RECEIVED: 'Received',
  CANCELLED: 'Cancelled',
};

/** Monday-to-Sunday week of `today` (yyyy-mm-dd). */
export function weekOf(today: string): { from: string; to: string } {
  const dow = new Date(`${today}T00:00:00Z`).getUTCDay(); // 0 = Sunday
  const from = addDays(today, -((dow + 6) % 7));
  return { from, to: addDays(from, 6) };
}

/** Home tile: planned rows arriving this week (or overdue and not received) – sections and MT. */
export function dueThisWeek(rows: { status: RollingStatus; arrival: string; sectionKey: string; qtyMt: number | null }[], today: string): { rows: number; sections: number; mt: number } {
  const w = weekOf(today);
  const due = rows.filter((r) => r.status === 'PLANNED' && r.arrival <= w.to);
  return { rows: due.length, sections: new Set(due.map((r) => r.sectionKey)).size, mt: Math.round(due.reduce((a, r) => a + (r.qtyMt ?? 0), 0) * 1000) / 1000 };
}

/**
 * The plan row a waiting line takes: same supplier + section, still PLANNED, the earliest arrival (a later row is a
 * second lot). null = no plan row – the line stays "Pending".
 */
export function rowForLine<T extends { status: RollingStatus; sectionKey: string; vendorMatch: boolean; arrival: string }>(rows: T[], sectionKey: string): T | null {
  const c = rows.filter((r) => r.status === 'PLANNED' && r.vendorMatch && r.sectionKey === sectionKey).sort((a, b) => a.arrival.localeCompare(b.arrival));
  return c[0] ?? null;
}

export const dmy = (ymd: string | null | undefined) => (ymd ? ymd.split('-').reverse().join('-') : '–');
