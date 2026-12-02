// Date helpers for the Accounts area (pure, YYYY-MM-DD strings, UTC arithmetic).

export const addDays = (ymd: string, n: number): string => {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
export const daysBetween = (from: string, to: string): number => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
/** Monday of the week holding `ymd`. */
export const weekStart = (ymd: string): string => {
  const d = new Date(`${ymd}T00:00:00Z`);
  const dow = (d.getUTCDay() + 6) % 7; // Mon = 0
  return addDays(ymd, -dow);
};
export const monthStart = (ymd: string): string => `${ymd.slice(0, 7)}-01`;
export const lastDayOfMonth = (y: number, m: number): number => new Date(Date.UTC(y, m, 0)).getUTCDate();
/** Date in month m (1-12) of year y on `day`, clamped to the month's last day. */
export const dateIn = (y: number, m: number, day: number): string => {
  const d = Math.min(Math.max(1, day), lastDayOfMonth(y, m));
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
};
/** Next monthly date on `day` on or after `from`. */
export function nextMonthly(from: string, day: number): string {
  const y = Number(from.slice(0, 4));
  const m = Number(from.slice(5, 7));
  const here = dateIn(y, m, day);
  if (here >= from) return here;
  return m === 12 ? dateIn(y + 1, 1, day) : dateIn(y, m + 1, day);
}
/** Financial year label ("2026-27") of `ymd` for a year starting in month `startMonth`. */
export function fyOf(ymd: string, startMonth = 4): string {
  const y = Number(ymd.slice(0, 4));
  const m = Number(ymd.slice(5, 7));
  const start = m >= startMonth ? y : y - 1;
  return startMonth === 1 ? String(start) : `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}
/** The 12 month starts (YYYY-MM-01) of FY `fy` ("2026-27" or "2026"). */
export function fyMonths(fy: string, startMonth = 4): string[] {
  const y0 = Number(fy.slice(0, 4));
  return Array.from({ length: 12 }, (_, i) => {
    const m0 = startMonth - 1 + i;
    const y = y0 + Math.floor(m0 / 12);
    return `${y}-${String((m0 % 12) + 1).padStart(2, '0')}-01`;
  });
}
