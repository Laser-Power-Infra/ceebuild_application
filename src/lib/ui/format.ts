/** Number and date formats of the Ceebuild UI (App Preview, section 12 "Numbers people can feel"). */

/** ₹ with Indian grouping: ₹8,41,500. */
export function inr(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return '–';
  const v = Math.round(n);
  const s = String(Math.abs(v));
  let last = s.slice(-3);
  let rest = s.slice(0, -3);
  if (rest) last = ',' + last;
  rest = rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',');
  return '₹' + (v < 0 ? '-' : '') + rest + last;
}

/** ₹ in lakh / crore: ₹6.24 Cr, ₹43.4 L, ₹84,150 under one lakh. */
export function inrShort(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return '–';
  const a = Math.abs(n);
  const sign = n < 0 ? '-' : '';
  if (a >= 1e7) return `₹${sign}${(a / 1e7).toFixed(2)} Cr`;
  if (a >= 1e5) return `₹${sign}${(a / 1e5).toFixed(a >= 1e6 ? 1 : 2)} L`;
  return inr(n);
}

/** Weight in MT with one decimal (kg under 1 MT). */
export function mt(kg: number | null | undefined, digits = 1): string {
  if (kg == null || !Number.isFinite(kg)) return '–';
  return Math.abs(kg) >= 1000 ? `${(kg / 1000).toFixed(digits)} MT` : `${Math.round(kg).toLocaleString('en-IN')} kg`;
}
export function mtOf(tonnes: number | null | undefined, digits = 1): string {
  return tonnes == null || !Number.isFinite(tonnes) ? '–' : `${tonnes.toFixed(digits)} MT`;
}

const D = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const M = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function toDate(d: string | Date | null | undefined): Date | null {
  if (!d) return null;
  const x = typeof d === 'string' ? new Date(d.length === 10 ? d + 'T00:00:00' : d) : d;
  return Number.isNaN(x.getTime()) ? null : x;
}
/** "Thu 3 Dec". */
export function dayDate(d: string | Date | null | undefined): string {
  const x = toDate(d);
  return x ? `${D[x.getDay()]} ${x.getDate()} ${M[x.getMonth()]}` : '–';
}
/** "3 Dec". */
export function shortDate(d: string | Date | null | undefined): string {
  const x = toDate(d);
  return x ? `${x.getDate()} ${M[x.getMonth()]}` : '–';
}
/** Whole days from `from` (default today) to `d`; negative = past. */
export function daysTo(d: string | Date | null | undefined, from: Date = new Date()): number | null {
  const x = toDate(d);
  if (!x) return null;
  const a = Date.UTC(from.getFullYear(), from.getMonth(), from.getDate());
  const b = Date.UTC(x.getFullYear(), x.getMonth(), x.getDate());
  return Math.round((b - a) / 864e5);
}
/** "in 4 days" / "today" / "5 days late". */
export function relDays(d: string | Date | null | undefined, from?: Date): string {
  const n = daysTo(d, from);
  if (n == null) return '–';
  if (n === 0) return 'today';
  if (n > 0) return `in ${n} day${n === 1 ? '' : 's'}`;
  return `${-n} day${n === -1 ? '' : 's'} late`;
}
