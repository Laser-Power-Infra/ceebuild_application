// Management dashboard + monthly MIS (agreed 01-12-2026): figure model, working capital days,
// contribution, profitability roll-ups. A figure whose data is not loaded is null with a reason and
// shows "–" + reason, never an estimate. Pure module.

export type Unit = 'Rs' | 'MT' | '%' | 'days' | 'count' | 'kg';
export interface Fig {
  label: string;
  value: number | null;
  unit: Unit;
  /** Why the value is "–" (data not loaded / not in the app), or a short basis note. */
  reason?: string | null;
  href?: string | null;
}
export const fig = (label: string, value: number | null, unit: Unit, reason: string | null = null, href: string | null = null): Fig => ({
  label,
  value: value === null || !Number.isFinite(value) ? null : value,
  unit,
  reason: value === null || !Number.isFinite(value as number) ? (reason ?? 'not available') : reason,
  href,
});

const inr = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 0 });
/** Display text: "–" when null; Rs in lakh above 1 lakh. */
export function fmtFig(f: Pick<Fig, 'value' | 'unit'>): string {
  if (f.value === null) return '–';
  const v = f.value;
  switch (f.unit) {
    case 'Rs':
      return Math.abs(v) >= 100000 ? `Rs ${(v / 100000).toFixed(2)} lakh` : `Rs ${inr(v)}`;
    case 'MT':
      return `${v.toFixed(1)} MT`;
    case 'kg':
      return `${inr(v)} kg`;
    case '%':
      return `${v.toFixed(1)} %`;
    case 'days':
      return `${Math.round(v)} days`;
    default:
      return inr(v);
  }
}

/** Debtor / creditor days = outstanding / (flow over the period / period days). */
export function wcDays(outstanding: number | null, flow: number | null, periodDays: number): number | null {
  if (outstanding === null || flow === null || !(flow > 0) || periodDays <= 0) return null;
  return Math.round((outstanding / (flow / periodDays)) * 10) / 10;
}

export interface MonthFlow {
  month: string; // yyyy-mm
  sales: number;
  purchase: number;
}
export interface MonthSnapshot {
  month: string;
  receivable: number | null;
  payable: number | null;
}
export interface WcPoint {
  month: string;
  debtorDays: number | null;
  creditorDays: number | null;
  netDays: number | null;
}
/**
 * 6-month working capital trend: for each month the latest receivable / payable snapshot (T10 / T11 as-on
 * dates inside the month) against the sales / purchase of the last 3 months up to it (90 days).
 */
export function wcTrend(flows: MonthFlow[], snaps: MonthSnapshot[], months: string[]): WcPoint[] {
  return months.map((m) => {
    const win = flows.filter((f) => f.month <= m && f.month >= lastMonths(m, 3)[0]);
    const sales = win.length ? win.reduce((a, f) => a + f.sales, 0) : null;
    const purchase = win.length ? win.reduce((a, f) => a + f.purchase, 0) : null;
    const s = snaps.find((x) => x.month === m);
    const d = wcDays(s?.receivable ?? null, sales, 90);
    const c = wcDays(s?.payable ?? null, purchase, 90);
    return { month: m, debtorDays: d, creditorDays: c, netDays: d !== null && c !== null ? Math.round((d - c) * 10) / 10 : null };
  });
}

/** The last `n` months up to and including `month` (yyyy-mm), oldest first. */
export function lastMonths(month: string, n: number): string[] {
  const [y, m] = month.split('-').map(Number);
  const out: string[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    out.push(d.toISOString().slice(0, 7));
  }
  return out;
}

/** Previous calendar month of a yyyy-mm-dd date (the MIS month run on the 5th). */
export function previousMonth(today: string): string {
  const [y, m] = today.split('-').map(Number);
  return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);
}
export const monthEnd = (month: string) => {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
};

/** Contribution = sales − variable cost (RM + job work + freight); null when sales or any cost head is not loaded. */
export function contribution(sales: number | null, variable: (number | null)[]): number | null {
  if (sales === null || variable.some((v) => v === null)) return null;
  return Math.round((sales - (variable as number[]).reduce((a, b) => a + b, 0)) * 100) / 100;
}

export interface ProfitLine {
  key: string;
  revenue: number;
  cost: number;
}
export interface ProfitGroup {
  key: string;
  revenue: number;
  cost: number;
  profit: number;
  marginPct: number | null;
  count: number;
}
/** Roll-up of profit rows by any key (client / state / product), largest revenue first. */
export function groupProfit(lines: ProfitLine[]): ProfitGroup[] {
  const m = new Map<string, ProfitGroup>();
  for (const l of lines) {
    const g = m.get(l.key) ?? { key: l.key, revenue: 0, cost: 0, profit: 0, marginPct: null, count: 0 };
    g.revenue += l.revenue;
    g.cost += l.cost;
    g.count++;
    m.set(l.key, g);
  }
  return [...m.values()]
    .map((g) => ({ ...g, revenue: Math.round(g.revenue), cost: Math.round(g.cost), profit: Math.round(g.revenue - g.cost), marginPct: g.revenue > 0 ? Math.round(((g.revenue - g.cost) / g.revenue) * 1000) / 10 : null }))
    .sort((a, b) => b.revenue - a.revenue);
}

/** True when the MIS for `month` may be generated on `today` (on / after `day` of the next month). */
export function misDue(month: string, today: string, day: number): boolean {
  const [y, m] = month.split('-').map(Number);
  const due = new Date(Date.UTC(y, m, Math.max(1, day))).toISOString().slice(0, 10);
  return today >= due;
}
