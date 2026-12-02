// Rolling 13-week cash flow (agreed 01-12-2026). Pure: the server collects the flows, this lays them on weeks.
// Inflows at actual client payment patterns, LC / BOE, discounting, releases; outflows committed + to-buy RM,
// job work, salaries, statutory, loans, capex. Minimum cash line -> red weeks + funding gap; scenarios shift inflows.
import { addDays, daysBetween, nextMonthly, weekStart } from './dates';

export type Direction = 'IN' | 'OUT';
export const SCENARIOS = ['BASE', 'BEST', 'WORST'] as const;
export type Scenario = (typeof SCENARIOS)[number];

export const IN_CATEGORIES = ['RECEIVABLE', 'LC_BOE', 'DISCOUNTING', 'RELEASE', 'OTHER_IN'] as const;
export const OUT_CATEGORIES = ['SUPPLIER', 'RM_COMMITTED', 'RM_TO_BUY', 'JOB_WORK', 'SALARY', 'STATUTORY', 'LOAN', 'CAPEX', 'OTHER_OUT'] as const;
export const CATEGORY_LABEL: Record<string, string> = {
  RECEIVABLE: 'Client receipts',
  LC_BOE: 'LC / BOE funds',
  DISCOUNTING: 'Bill discounting / VBD',
  RELEASE: 'Retention / PBG releases',
  OTHER_IN: 'Other inflows',
  SUPPLIER: 'Supplier bills (payables / plan)',
  RM_COMMITTED: 'RM ordered (committed)',
  RM_TO_BUY: 'RM to buy (indent not ordered)',
  JOB_WORK: 'Job work / contractors',
  SALARY: 'Salaries & wages',
  STATUTORY: 'Statutory (GST, TDS, PF / ESI…)',
  LOAN: 'Loan EMI / interest',
  CAPEX: 'Capex',
  OTHER_OUT: 'Other outflows',
};

export interface Flow {
  date: string; // YYYY-MM-DD (past dates are moved to today)
  direction: Direction;
  category: string;
  amount: number;
  label?: string;
  source?: string;
  /** Inflow not shifted / scaled by the scenario (e.g. already funded LC). */
  firm?: boolean;
}

export interface ScenarioParams {
  inflowShiftDays: number; // + later, - earlier
  inflowPct: number; // share of (non-firm) inflows that come, %
}

export interface CashWeek {
  index: number;
  start: string;
  end: string;
  opening: number;
  inflow: number;
  outflow: number;
  net: number;
  closing: number;
  byCategory: Record<string, number>; // signed: + in, - out
  red: boolean;
  gap: number; // funding gap below the minimum cash line (0 when not red)
}

export interface CashFlowResult {
  start: string;
  opening: number;
  minCash: number | null;
  weeks: CashWeek[];
  redWeeks: number[];
  maxGap: number;
  lowest: { week: number; closing: number } | null;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Average days from invoice to receipt per client (from paid invoices); clients without history are absent. */
export function paymentPattern(pairs: { client: string; invoiceDate: string; receiptDate: string; amount?: number }[]): Map<string, number> {
  const acc = new Map<string, { w: number; d: number }>();
  for (const p of pairs) {
    const days = daysBetween(p.invoiceDate, p.receiptDate);
    if (!Number.isFinite(days) || days < 0) continue;
    const w = p.amount && p.amount > 0 ? p.amount : 1;
    const k = p.client.trim().toUpperCase();
    const a = acc.get(k) ?? { w: 0, d: 0 };
    a.w += w;
    a.d += days * w;
    acc.set(k, a);
  }
  return new Map([...acc].map(([k, a]) => [k, Math.round(a.d / a.w)]));
}

/** Expected collection date of a bill: bill date + the client's actual payment days, else its due date, else bill + default days; never before today. */
export function expectedCollection(bill: { client: string; billDate: string | null; dueDate: string | null }, pattern: Map<string, number>, defaultDays: number, today: string): { date: string; basis: string } {
  const days = pattern.get(bill.client.trim().toUpperCase());
  let date: string;
  let basis: string;
  if (bill.billDate && days !== undefined) {
    date = addDays(bill.billDate, days);
    basis = `client pays in ~${days} days`;
  } else if (bill.dueDate) {
    date = bill.dueDate;
    basis = 'due date';
  } else {
    date = addDays(bill.billDate ?? today, defaultDays);
    basis = `default ${defaultDays} days`;
  }
  if (date < today) return { date: today, basis: `${basis} – overdue` };
  return { date, basis };
}

/** Monthly occurrences of `amount` on `day` between from and to (inclusive). */
export function monthlyFlows(from: string, to: string, day: number, f: Omit<Flow, 'date'>): Flow[] {
  const out: Flow[] = [];
  let d = nextMonthly(from, day);
  while (d <= to) {
    out.push({ ...f, date: d });
    d = nextMonthly(addDays(d, 1), day);
  }
  return out;
}

/** Weekly occurrences from `from` (each week's Monday or `from`) to `to`. */
export function weeklyFlows(from: string, to: string, f: Omit<Flow, 'date'>): Flow[] {
  const out: Flow[] = [];
  for (let d = from; d <= to; d = addDays(d, 7)) out.push({ ...f, date: d });
  return out;
}

export function applyScenario(flows: Flow[], p: ScenarioParams): Flow[] {
  return flows.map((f) => {
    if (f.direction !== 'IN' || f.firm) return f;
    return { ...f, date: addDays(f.date, p.inflowShiftDays), amount: r2((f.amount * p.inflowPct) / 100) };
  });
}

/** Lay flows on `weeks` weeks from the Monday of `today`. Flows dated before today count in week 1; after the horizon are dropped. */
export function buildCashFlow(opts: { today: string; opening: number; minCash: number | null; flows: Flow[]; weeks?: number }): CashFlowResult {
  const n = opts.weeks ?? 13;
  const start = weekStart(opts.today);
  const weeks: CashWeek[] = [];
  let bal = opts.opening;
  for (let i = 0; i < n; i++) {
    const ws = addDays(start, i * 7);
    const we = addDays(ws, 6);
    const byCategory: Record<string, number> = {};
    let inflow = 0;
    let outflow = 0;
    for (const f of opts.flows) {
      const d = f.date < opts.today ? opts.today : f.date;
      if (d < ws || d > we) continue;
      if (f.direction === 'IN') inflow += f.amount;
      else outflow += f.amount;
      byCategory[f.category] = (byCategory[f.category] ?? 0) + (f.direction === 'IN' ? f.amount : -f.amount);
    }
    const opening = bal;
    bal = opening + inflow - outflow;
    const red = opts.minCash !== null && bal < opts.minCash;
    weeks.push({ index: i + 1, start: ws, end: we, opening: r2(opening), inflow: r2(inflow), outflow: r2(outflow), net: r2(inflow - outflow), closing: r2(bal), byCategory, red, gap: red ? r2((opts.minCash as number) - bal) : 0 });
  }
  const redWeeks = weeks.filter((w) => w.red).map((w) => w.index);
  const lowestW = weeks.reduce<CashWeek | null>((a, w) => (!a || w.closing < a.closing ? w : a), null);
  return { start, opening: r2(opts.opening), minCash: opts.minCash, weeks, redWeeks, maxGap: weeks.reduce((a, w) => Math.max(a, w.gap), 0), lowest: lowestW ? { week: lowestW.index, closing: lowestW.closing } : null };
}

/** Red weeks within the first `n` weeks (n8n WhatsApp alert). */
export function redWeeksWithin(r: CashFlowResult, n: number): CashWeek[] {
  return r.weeks.filter((w) => w.red && w.index <= n);
}

/** WhatsApp text for the red-week alert (no account numbers, Rs in lakh). */
export function cashAlertText(r: CashFlowResult, n: number): string | null {
  const red = redWeeksWithin(r, n);
  if (!red.length) return null;
  const lakh = (v: number) => `Rs ${(v / 1e5).toFixed(1)} lakh`;
  const first = red[0];
  return `Cash alert: ${red.length} red week(s) in the next ${n} weeks. First: week ${first.index} (${first.start}) closing ${lakh(first.closing)} vs minimum ${lakh(r.minCash ?? 0)}, funding gap ${lakh(first.gap)}. Max gap ${lakh(Math.max(...red.map((w) => w.gap)))}. See /accounts/cashflow.`;
}

/** Limit utilisation of CC / OD accounts: drawn = −balance (a debit balance), % of the sanctioned limit. */
export function limitUtilisation(a: { kind: string; limit: number | null; balance: number | null }): { drawn: number | null; pct: number | null; headroom: number | null } {
  if (a.balance === null) return { drawn: null, pct: null, headroom: null };
  const isLimit = ['CC', 'OD', 'WCDL'].includes(a.kind.toUpperCase());
  if (!isLimit) return { drawn: null, pct: null, headroom: null };
  const drawn = Math.max(0, -a.balance);
  if (!a.limit) return { drawn, pct: null, headroom: null };
  return { drawn, pct: r2((drawn / a.limit) * 100), headroom: r2(a.limit - drawn) };
}

/** Forecast vs actual: per week of a past snapshot, forecast closing vs the actual bank position at the week end. */
export function forecastVsActual(snapshotWeeks: { start: string; end: string; closing: number }[], actualAt: (ymd: string) => number | null): { start: string; forecast: number; actual: number | null; diff: number | null; diffPct: number | null }[] {
  return snapshotWeeks.map((w) => {
    const actual = actualAt(w.end);
    const diff = actual === null ? null : r2(actual - w.closing);
    return { start: w.start, forecast: w.closing, actual, diff, diffPct: diff === null || w.closing === 0 ? null : r2((diff / Math.abs(w.closing)) * 100) };
  });
}
