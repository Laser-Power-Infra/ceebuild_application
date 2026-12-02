// Machine breakdown log (Puja 01-12-2026, checklist item 32): downtime hours per machine per month.
// A breakdown still open (no "to") runs until `now`. A breakdown crossing a month end is split, by IST
// calendar month.

const IST_MS = 330 * 60_000;

export interface BreakdownSpan {
  fromAt: string; // ISO
  toAt: string | null; // ISO, null = still down
}

/** yyyy-mm (IST) of an instant. */
export const istMonth = (ms: number) => new Date(ms + IST_MS).toISOString().slice(0, 7);

/** Start (UTC ms) of the IST month after the one holding `ms`. */
function nextIstMonthStart(ms: number) {
  const d = new Date(ms + IST_MS);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1) - IST_MS;
}

/** Downtime hours by IST month (yyyy-mm), rounded to 0.01 h. */
export function downtimeByMonth(spans: BreakdownSpan[], nowIso: string): Map<string, number> {
  const out = new Map<string, number>();
  const now = Date.parse(nowIso);
  for (const s of spans) {
    let a = Date.parse(s.fromAt);
    const b = s.toAt ? Date.parse(s.toAt) : now;
    if (!Number.isFinite(a) || !Number.isFinite(b) || b <= a) continue;
    while (a < b) {
      const end = Math.min(b, nextIstMonthStart(a));
      const m = istMonth(a);
      out.set(m, (out.get(m) ?? 0) + (end - a) / 3_600_000);
      a = end;
    }
  }
  for (const [k, v] of out) out.set(k, Math.round(v * 100) / 100);
  return out;
}

/** Hours of one breakdown (open = until now). */
export function breakdownHours(s: BreakdownSpan, nowIso: string): number {
  const a = Date.parse(s.fromAt);
  const b = s.toAt ? Date.parse(s.toAt) : Date.parse(nowIso);
  return b > a ? Math.round(((b - a) / 3_600_000) * 100) / 100 : 0;
}
