/**
 * Tiny 5-field cron matcher for the in-app scheduler (02-12-2026 r2), evaluated in Asia/Kolkata.
 * Fields: minute hour day-of-month month day-of-week (0 or 7 = Sunday). Each field: "*", "n",
 * "a-b", "a,b,c", step "* /n" or "a-b/n" (no names, no L / W / #). Pure (tested).
 */

const RANGES: [number, number][] = [
  [0, 59],
  [0, 23],
  [1, 31],
  [1, 12],
  [0, 7],
];

function parseField(f: string, [lo, hi]: [number, number]): Set<number> | null {
  const out = new Set<number>();
  for (const part of f.split(',')) {
    const m = part.trim().match(/^(\*|\d+(?:-\d+)?)(?:\/(\d+))?$/);
    if (!m) return null;
    let a = lo;
    let b = hi;
    if (m[1] !== '*') {
      const [x, y] = m[1].split('-').map(Number);
      a = x;
      b = y ?? (m[2] ? hi : x);
    }
    const step = m[2] ? Number(m[2]) : 1;
    if (a < lo || b > hi || a > b || step < 1) return null;
    for (let v = a; v <= b; v += step) out.add(v);
  }
  return out;
}

export interface CronSpec {
  fields: Set<number>[];
  domStar: boolean;
  dowStar: boolean;
}

export function parseCron(expr: string): CronSpec | null {
  const parts = expr.trim().split(/\s+/);
  if (parts.length !== 5) return null;
  const fields: Set<number>[] = [];
  for (let i = 0; i < 5; i++) {
    const s = parseField(parts[i], RANGES[i]);
    if (!s) return null;
    fields.push(s);
  }
  if (fields[4].has(7)) fields[4].add(0);
  return { fields, domStar: parts[2] === '*', dowStar: parts[4] === '*' };
}

export const cronValid = (expr: string) => parseCron(expr) !== null;

export interface IstParts {
  minute: number;
  hour: number;
  dom: number;
  month: number;
  dow: number;
}

/** Wall-clock parts of a moment in IST (UTC+5:30, no DST). */
export function istParts(d: Date): IstParts {
  const t = new Date(d.getTime() + 330 * 60_000);
  return { minute: t.getUTCMinutes(), hour: t.getUTCHours(), dom: t.getUTCDate(), month: t.getUTCMonth() + 1, dow: t.getUTCDay() };
}

/** Slot key = the IST minute, e.g. "2026-12-03T10:05" (one run per job + slot). */
export const slotKey = (d: Date) => new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 16);

/** Standard cron rule: when both day-of-month and day-of-week are restricted, either matches. */
export function cronMatches(spec: CronSpec | string, d: Date): boolean {
  const c = typeof spec === 'string' ? parseCron(spec) : spec;
  if (!c) return false;
  const p = istParts(d);
  const [mi, h, dom, mon, dow] = c.fields;
  if (!mi.has(p.minute) || !h.has(p.hour) || !mon.has(p.month)) return false;
  const domOk = dom.has(p.dom);
  const dowOk = dow.has(p.dow);
  if (c.domStar && c.dowStar) return true;
  if (c.domStar) return dowOk;
  if (c.dowStar) return domOk;
  return domOk || dowOk;
}

/** Whole minutes after `from` (exclusive) up to `to` (inclusive), at most `max` (catch-up after a slow tick). */
export function minutesBetween(from: Date, to: Date, max = 10): Date[] {
  const start = Math.floor(from.getTime() / 60_000) + 1;
  const end = Math.floor(to.getTime() / 60_000);
  const out: Date[] = [];
  for (let m = Math.max(start, end - max + 1); m <= end; m++) out.push(new Date(m * 60_000));
  return out;
}

/** Next time (minute resolution) the expression fires after `from`, within `days` (null if none). */
export function nextRun(expr: string, from: Date, days = 40): Date | null {
  const c = parseCron(expr);
  if (!c) return null;
  let m = Math.floor(from.getTime() / 60_000) + 1;
  const end = m + days * 1440;
  for (; m < end; m++) {
    const d = new Date(m * 60_000);
    if (cronMatches(c, d)) return d;
  }
  return null;
}

/** Short JSON summary of a job result for the run log (max chars). */
export function summariseResult(v: unknown, max = 2000): string {
  let s: string;
  try {
    s = typeof v === 'string' ? v : JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? x.toString() : x));
  } catch {
    s = String(v);
  }
  s = s ?? '';
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

/** The scheduler runs only on the server with SCHEDULER_ENABLED=1, never in tests. */
export function schedulerAllowed(env: Record<string, string | undefined>): boolean {
  return env.SCHEDULER_ENABLED === '1' && env.NODE_ENV !== 'test' && !env.NODE_TEST_CONTEXT;
}
