// Growth – enquiry pipeline, party-wise conversion, follow-ups, dormant clients, free capacity
// (Puja 01-12-2026: Enquiries page msg 23:25 + Growth / management controls 7D; final mail 02-12-2026).
// Pure module (no server imports): used by the Growth / Enquiries pages and tests/growth.test.ts.

export const LASER_GROUP = 'Laser (group)';

/** Laser party name patterns (growth_settings.laser_party_patterns), lower-case substrings. */
export function isLaserParty(name: string | null | undefined, patterns: string[]): boolean {
  const n = String(name ?? '').toLowerCase();
  if (!n) return false;
  return patterns.some((p) => p.trim() && n.includes(p.trim().toLowerCase()));
}

/** Party key for the conversion table: every Laser order / enquiry is clubbed as "Laser (group)". */
export function partyGroup(name: string | null | undefined, patterns: string[]): string {
  if (isLaserParty(name, patterns)) return LASER_GROUP;
  const n = String(name ?? '').trim().replace(/\s+/g, ' ');
  return n || 'Unknown party';
}

export type EnquiryStage = 'ENQUIRY' | 'QUOTED' | 'CONVERTED' | 'LOST' | 'REGRET';

export interface PipelineEnquiry {
  id: number;
  party: string | null;
  state: string | null;
  /** Offer approved / sent (date) – "quoted". */
  quotedOn: string | null;
  ordered: boolean;
  outcome: string | null;
  /** Enquiry quantity (sum of item qty in the enquiry unit, MT where known) and quoted value (Rs). */
  qtyMt: number | null;
  value: number | null;
  mailDate: string | null;
}

export function stageOf(e: Pick<PipelineEnquiry, 'quotedOn' | 'ordered' | 'outcome'>): EnquiryStage {
  if (e.ordered || e.outcome === 'PO') return 'CONVERTED';
  if (e.outcome === 'LOST') return 'LOST';
  if (e.outcome === 'REGRET') return 'REGRET';
  if (e.quotedOn) return 'QUOTED';
  return 'ENQUIRY';
}

export interface ConversionRow {
  party: string;
  laser: boolean;
  states: string[];
  enquiries: number;
  quoted: number;
  converted: number;
  lost: number;
  /** Converted / quoted (number), null when nothing quoted. */
  convPctNo: number | null;
  qtyQuoted: number;
  qtyConverted: number;
  convPctQty: number | null;
  valueQuoted: number;
  valueConverted: number;
  convPctValue: number | null;
}

const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 1000) / 10 : null);

/**
 * Party-wise conversion by number / qty / value. "Quoted" counts every enquiry that reached an offer
 * (incl. converted and lost after the offer); conversion = converted / quoted.
 */
export function conversionByParty(rows: PipelineEnquiry[], laserPatterns: string[]): ConversionRow[] {
  const map = new Map<string, ConversionRow>();
  for (const r of rows) {
    const key = partyGroup(r.party, laserPatterns);
    let c = map.get(key);
    if (!c) {
      c = { party: key, laser: key === LASER_GROUP, states: [], enquiries: 0, quoted: 0, converted: 0, lost: 0, convPctNo: null, qtyQuoted: 0, qtyConverted: 0, convPctQty: null, valueQuoted: 0, valueConverted: 0, convPctValue: null };
      map.set(key, c);
    }
    const st = stageOf(r);
    c.enquiries++;
    if (r.state && !c.states.includes(r.state)) c.states.push(r.state);
    const quoted = st === 'CONVERTED' || st === 'QUOTED' || (st === 'LOST' && !!r.quotedOn);
    if (quoted) {
      c.quoted++;
      c.qtyQuoted += r.qtyMt ?? 0;
      c.valueQuoted += r.value ?? 0;
    }
    if (st === 'CONVERTED') {
      c.converted++;
      c.qtyConverted += r.qtyMt ?? 0;
      c.valueConverted += r.value ?? 0;
    }
    if (st === 'LOST') c.lost++;
  }
  const out = [...map.values()].map((c) => ({
    ...c,
    states: c.states.sort(),
    convPctNo: pct(c.converted, c.quoted),
    convPctQty: pct(c.qtyConverted, c.qtyQuoted),
    convPctValue: pct(c.valueConverted, c.valueQuoted),
  }));
  return out.sort((a, b) => Number(b.laser) - Number(a.laser) || b.enquiries - a.enquiries || a.party.localeCompare(b.party));
}

export interface Funnel {
  prospects: number;
  enquiries: number;
  quoted: number;
  converted: number;
}

/** Prospects -> enquiries -> quoted -> converted, split Laser vs outside. */
export function pipelineFunnel(rows: PipelineEnquiry[], laserPatterns: string[], prospects: number): { laser: Funnel; outside: Funnel } {
  const f = (): Funnel => ({ prospects: 0, enquiries: 0, quoted: 0, converted: 0 });
  const laser = f();
  const outside = { ...f(), prospects };
  for (const r of rows) {
    const t = isLaserParty(r.party, laserPatterns) ? laser : outside;
    const st = stageOf(r);
    t.enquiries++;
    if (st === 'QUOTED' || st === 'CONVERTED' || (st === 'LOST' && r.quotedOn)) t.quoted++;
    if (st === 'CONVERTED') t.converted++;
  }
  return { laser, outside };
}

// ---------------------------------------------------------------- quote follow-ups (day 3 / 7 / 15)

export const DAY_MS = 86_400_000;
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
export const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);

/** "3,7,15" -> [3,7,15] (growth_settings.quote_followup_days); bad entries dropped, sorted. */
export function parseDays(s: string | null | undefined): number[] {
  return [...new Set(String(s ?? '').split(/[,;\s]+/).map((x) => Number(x)).filter((n) => Number.isInteger(n) && n > 0))].sort((a, b) => a - b);
}

export interface FollowupDue {
  step: number;
  dueOn: string;
  overdueDays: number;
}

/**
 * The follow-up step due on an open sent quote: the earliest step (day N after sending) reached and
 * not yet logged. Null when no step is due yet or all are done.
 */
export function quoteFollowupDue(sentOn: string, steps: number[], doneSteps: number[], today: string): FollowupDue | null {
  const age = daysBetween(sentOn, today);
  for (const s of steps) {
    if (doneSteps.includes(s)) continue;
    if (age >= s) return { step: s, dueOn: addDays(sentOn, s), overdueDays: age - s };
    return null;
  }
  return null;
}

export interface ClientOrder {
  client: string | null;
  poDate: string;
  value: number | null;
}
export interface DormantClient {
  client: string;
  lastOrder: string;
  daysSince: number;
  orders: number;
  value: number;
}

/** Clients (Laser clubbed) whose last order is older than `days` – reactivation list. */
export function dormantClients(orders: ClientOrder[], days: number, today: string, laserPatterns: string[]): DormantClient[] {
  const map = new Map<string, DormantClient>();
  for (const o of orders) {
    const k = partyGroup(o.client, laserPatterns);
    const c = map.get(k) ?? { client: k, lastOrder: o.poDate, daysSince: 0, orders: 0, value: 0 };
    c.orders++;
    c.value += o.value ?? 0;
    if (o.poDate > c.lastOrder) c.lastOrder = o.poDate;
    map.set(k, c);
  }
  return [...map.values()]
    .map((c) => ({ ...c, daysSince: daysBetween(c.lastOrder, today) }))
    .filter((c) => c.daysSince >= days)
    .sort((a, b) => b.value - a.value);
}

// ---------------------------------------------------------------- free capacity to sell

export interface BookLine {
  balanceMt: number;
  /** Delivery due (yyyy-mm-dd); null = no date (counted in the first window). */
  due: string | null;
}
export interface CapacityWindow {
  days: number;
  capacityMt: number;
  bookedMt: number;
  freeMt: number;
  utilisationPct: number | null;
}

/**
 * Free capacity in the next 30 / 60 / 90 days: capacity = MT per working day × working days in the
 * window; booked = order-book balance due inside the window (overdue / undated balance counts in every
 * window, it must be made first). Null capacity (not set) -> nulls handled by the caller.
 */
export function freeCapacity(book: BookLine[], mtPerDay: number, workDaysPerMonth: number, today: string, windows: number[] = [30, 60, 90]): CapacityWindow[] {
  return windows.map((days) => {
    const capacityMt = Math.round(mtPerDay * workDaysPerMonth * (days / 30) * 10) / 10;
    const end = addDays(today, days);
    const bookedMt = Math.round(book.filter((b) => b.balanceMt > 0 && (!b.due || b.due <= end)).reduce((a, b) => a + b.balanceMt, 0) * 10) / 10;
    return { days, capacityMt, bookedMt, freeMt: Math.round((capacityMt - bookedMt) * 10) / 10, utilisationPct: capacityMt > 0 ? Math.round((bookedMt / capacityMt) * 1000) / 10 : null };
  });
}

// ---------------------------------------------------------------- lost enquiries by reason

export interface LostRow {
  month: string; // yyyy-mm
  reasonCode: string | null;
}
/** Month × reason counts; a lost enquiry without a code is "UNCODED" (old rows before the code was mandatory). */
export function lostByReason(rows: LostRow[]): { month: string; counts: Record<string, number>; total: number }[] {
  const map = new Map<string, Record<string, number>>();
  for (const r of rows) {
    const m = map.get(r.month) ?? {};
    const k = r.reasonCode || 'UNCODED';
    m[k] = (m[k] ?? 0) + 1;
    map.set(r.month, m);
  }
  return [...map.entries()].sort((a, b) => b[0].localeCompare(a[0])).map(([month, counts]) => ({ month, counts, total: Object.values(counts).reduce((a, b) => a + b, 0) }));
}

/** Target vs actual; target null = "pending input from Puja". */
export function targetProgress(target: number | null, actual: number, elapsedFraction: number): { pct: number | null; onTrack: boolean | null } {
  if (target === null || target <= 0) return { pct: null, onTrack: null };
  const p = Math.round((actual / target) * 1000) / 10;
  return { pct: p, onTrack: actual >= target * elapsedFraction };
}

/** Fraction of the financial year (Apr–Mar) elapsed on `today`. */
export function fyElapsed(today: string): number {
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7));
  const start = m >= 4 ? `${y}-04-01` : `${y - 1}-04-01`;
  return Math.min(1, Math.max(0, daysBetween(start, today) / 365));
}
