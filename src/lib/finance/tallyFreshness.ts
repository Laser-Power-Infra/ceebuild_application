/**
 * "Tally data: 01-Apr-2026 to 30-Nov-2026 · last updated 05-Dec-2026 6:10 PM" (Puja 06-12-2026): one line under the
 * title of every Accounts page that uses Tally data; amber when the last import is older than TALLY_STALE_DAYS
 * (acc_settings, default 7). Pure.
 */
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const IST = 5.5 * 3600000;

/** "2026-04-01" -> "01-Apr-2026". */
export function fmtDay(ymd: string): string {
  const [y, m, d] = ymd.slice(0, 10).split('-');
  return `${d}-${MON[Number(m) - 1]}-${y}`;
}
/** Instant -> "05-Dec-2026 6:10 PM" (IST). */
export function fmtStamp(at: Date): string {
  const t = new Date(at.getTime() + IST);
  const h = t.getUTCHours();
  const mm = String(t.getUTCMinutes()).padStart(2, '0');
  return `${fmtDay(t.toISOString())} ${h % 12 || 12}:${mm} ${h < 12 ? 'AM' : 'PM'}`;
}

export interface TallyFreshness {
  from: string | null;
  to: string | null;
  lastAt: Date | null;
}
export function tallyFreshLine(f: TallyFreshness, now: Date, staleDays: number): { text: string; stale: boolean } {
  if (!f.lastAt && !f.from) return { text: 'Tally data: not loaded yet', stale: true };
  const period = f.from && f.to ? `${fmtDay(f.from)} to ${fmtDay(f.to)}` : 'no vouchers';
  const stale = !f.lastAt || now.getTime() - f.lastAt.getTime() > staleDays * 86400000;
  return { text: `Tally data: ${period} · last updated ${f.lastAt ? fmtStamp(f.lastAt) : '–'}`, stale };
}
