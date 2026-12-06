/**
 * Accounts gaps – ageing, escalation, "Fixed in Tally" tick and the monthly gap mail (Puja 06-12-2026, "include all u
 * suggested": gap ageing / escalation, a "fixed in Tally" tick with a remark, a monthly gap summary mail). Pure.
 *
 * Age = days since the gap's own entry date. Ageing (amber) after GAP_WARN_DAYS, escalated (red, listed in the mail)
 * after GAP_ESCALATE_DAYS – both Accounts settings. A ticked gap waits for the next Tally load; if it is still found
 * after a load that started later than the tick, it is "Still open after Tally load" and counts as open again.
 */

export interface GapMark {
  status: string;
  remark: string;
  markedBy: string | null;
  /** ISO timestamp. */
  markedAt: string;
}

export type GapState = 'OPEN' | 'MARKED' | 'STILL_OPEN';
export type GapLevel = 'new' | 'ageing' | 'escalated' | 'marked';
export type AgeBucket = '0-7' | '8-30' | '31-90' | '>90' | 'no date';
export const AGE_BUCKETS: AgeBucket[] = ['0-7', '8-30', '31-90', '>90', 'no date'];

export interface GapOpts {
  today: string;
  warnDays: number;
  escalateDays: number;
  /** ISO start of the latest Tally load of the reports behind a check (null = never loaded since). */
  lastLoadOf: (check: string) => string | null;
}

/** Gap keys per check – the same key on the screen (tick) and in the register (ageing / mail). */
export const GK = {
  wronghead: (r: { kind: string; key: string }) => `${r.kind}:${r.key}`,
  cash: (r: { kind: string; source: string; ref: string | null; who: string | null; date: string }) => `${r.kind}:${r.source}:${r.ref ?? r.who ?? ''}:${r.date}`,
  bankStmt: (id: number) => `S:${id}`,
  bankBook: (key: string) => `B:${key}`,
  inv: (r: { status: string; gstin: string | null; invoiceNo: string | null }) => `${r.status}:${r.gstin ?? ''}:${r.invoiceNo ?? ''}`,
  credit: (r: { status: string; party: string }) => `${r.status}:${r.party}`,
  flowTally: (k: string) => `T:${k}`,
  flowApp: (k: string) => `A:${k}`,
  flowDiff: (k: string) => `D:${k}`,
  stock: (section: string) => section,
  party: (stmtId: number, key: string) => `${stmtId}:${key}`,
};

/** Tally reports behind each check: a tick is "still open" only after one of these is loaded again. */
export const CHECK_REPORTS: Record<string, string[]> = {
  wronghead: ['T05', 'T06', 'T16'],
  steel: ['T05', 'T13', 'T14', 'T01', 'T15'],
  cash: ['T05', 'T19'],
  bank: ['T09', 'T19'],
  gstr1: ['T01'],
  gstr2b: ['T05', 'T06'],
  gstr7: ['T09'],
  as26: ['T09'],
  tdsret: ['T05', 'T06'],
  party: ['T01', 'T04', 'T05', 'T06', 'T09', 'T19'],
};

export const markKey = (check: string, key: string) => `${check}|${key}`.slice(0, 241);

/**
 * Steel stock gaps are compared only from the opening-stock date (Puja 06-12-2026, fix list 14: gaps up to 614 days
 * old, from before the opening stock, are noise). `steel` = a check comparing steel (steel stock Tally ↔ factory /
 * store, and the Tally ↔ execution flows counted in kg: receipts, job-work, dispatch, invoices). A steel gap dated
 * before `from` is dropped; an undated one stays (its age is unknown). Other checks are untouched.
 */
export function steelGapsFrom<T extends { date: string | null }>(items: T[], from: string | null, steel: (g: T) => boolean): T[] {
  if (!from) return items;
  return items.filter((g) => !steel(g) || !g.date || g.date.slice(0, 10) >= from);
}

export function ageDays(date: string | null | undefined, today: string): number | null {
  if (!date || !/^\d{4}-\d{2}-\d{2}/.test(date)) return null;
  const d = Math.round((Date.parse(`${today.slice(0, 10)}T00:00:00Z`) - Date.parse(`${date.slice(0, 10)}T00:00:00Z`)) / 86_400_000);
  return Number.isFinite(d) ? Math.max(0, d) : null;
}

export function ageBucket(days: number | null): AgeBucket {
  if (days === null) return 'no date';
  if (days <= 7) return '0-7';
  if (days <= 30) return '8-30';
  if (days <= 90) return '31-90';
  return '>90';
}

/** Ticked + no Tally load since the tick = MARKED (waiting); ticked + loaded later and the gap is still there = STILL_OPEN. */
export function gapState(mark: GapMark | null | undefined, lastLoadAt: string | null): GapState {
  if (!mark) return 'OPEN';
  if (lastLoadAt && lastLoadAt > mark.markedAt) return 'STILL_OPEN';
  return 'MARKED';
}

export function gapLevel(days: number | null, state: GapState, o: Pick<GapOpts, 'warnDays' | 'escalateDays'>): GapLevel {
  if (state === 'MARKED') return 'marked';
  if (state === 'STILL_OPEN') return 'escalated';
  if (days !== null && days > o.escalateDays) return 'escalated';
  if (days !== null && days > o.warnDays) return 'ageing';
  return 'new';
}

export interface GapItem {
  check: string;
  checkLabel: string;
  key: string;
  date: string | null;
  party: string | null;
  ref: string | null;
  text: string;
  amount: number | null;
  href: string;
}
export interface AgedGap extends GapItem {
  days: number | null;
  bucket: AgeBucket;
  state: GapState;
  level: GapLevel;
  mark: GapMark | null;
}

export function ageGaps(items: GapItem[], marks: Map<string, GapMark>, o: GapOpts): AgedGap[] {
  return items.map((g) => {
    const mark = marks.get(markKey(g.check, g.key)) ?? null;
    const days = ageDays(g.date, o.today);
    const state = gapState(mark, o.lastLoadOf(g.check));
    return { ...g, days, bucket: ageBucket(days), state, level: gapLevel(days, state, o), mark };
  });
}

export interface CheckSummary {
  check: string;
  label: string;
  href: string;
  open: number;
  escalated: number;
  marked: number;
  stillOpen: number;
  rs: number;
  oldestDays: number | null;
}
export interface GapSummary {
  open: number;
  escalated: number;
  marked: number;
  stillOpen: number;
  rsOpen: number;
  buckets: Record<AgeBucket, { n: number; rs: number }>;
  byCheck: CheckSummary[];
}

/** Open = not ticked (or ticked and still there after a Tally load). Ticked-and-waiting gaps are counted apart. */
export function summariseGaps(gaps: AgedGap[]): GapSummary {
  const buckets = Object.fromEntries(AGE_BUCKETS.map((b) => [b, { n: 0, rs: 0 }])) as GapSummary['buckets'];
  const by = new Map<string, CheckSummary>();
  let open = 0;
  let escalated = 0;
  let marked = 0;
  let stillOpen = 0;
  let rsOpen = 0;
  for (const g of gaps) {
    const c = by.get(g.check) ?? { check: g.check, label: g.checkLabel, href: g.href, open: 0, escalated: 0, marked: 0, stillOpen: 0, rs: 0, oldestDays: null };
    by.set(g.check, c);
    if (g.state === 'MARKED') {
      marked++;
      c.marked++;
      continue;
    }
    const amt = Math.abs(g.amount ?? 0);
    open++;
    rsOpen += amt;
    c.open++;
    c.rs += amt;
    if (g.state === 'STILL_OPEN') {
      stillOpen++;
      c.stillOpen++;
    }
    if (g.level === 'escalated') {
      escalated++;
      c.escalated++;
    }
    buckets[g.bucket].n++;
    buckets[g.bucket].rs += amt;
    if (g.days !== null && (c.oldestDays === null || g.days > c.oldestDays)) c.oldestDays = g.days;
  }
  return { open, escalated, marked, stillOpen, rsOpen: Math.round(rsOpen), buckets, byCheck: [...by.values()].sort((a, b) => b.escalated - a.escalated || b.open - a.open) };
}

const rs = (v: number | null) => (v === null ? '–' : `Rs ${Math.round(v).toLocaleString('en-IN')}`);
const dmy = (s: string | null) => (s ? s.slice(0, 10).split('-').reverse().join('-') : '–');

/**
 * The monthly gap mail (plain text, sent by the scheduler job accounts-gaps-monthly behind its auto-send): totals,
 * ageing buckets, per check, then every escalated / still-open gap, largest first.
 */
export function gapMail(gaps: AgedGap[], o: { month: string; baseUrl: string; escalateDays: number; notLoaded: string[]; steelFrom?: string | null }) {
  const s = summariseGaps(gaps);
  const hot = gaps.filter((g) => g.state !== 'MARKED' && g.level === 'escalated').sort((a, b) => Math.abs(b.amount ?? 0) - Math.abs(a.amount ?? 0) || (b.days ?? 0) - (a.days ?? 0));
  const url = `${o.baseUrl.replace(/\/$/, '')}/accounts/tally`;
  const subject = `Ceebuild accounts gaps – ${o.month}: ${s.open} open, ${s.escalated} escalated`;
  const lines = [
    `Accounts gaps (Tally vs execution, tax portals, bank, checks) – ${o.month}`,
    '',
    `Open: ${s.open} gap(s), ${rs(s.rsOpen)}`,
    `Escalated (older than ${o.escalateDays} days, or marked fixed but still in Tally): ${s.escalated}`,
    `Marked fixed but still in Tally after the next load: ${s.stillOpen}`,
    `Marked fixed, waiting for the next Tally load: ${s.marked}`,
    '',
    'Ageing of open gaps:',
    ...AGE_BUCKETS.filter((b) => s.buckets[b].n).map((b) => `- ${b === 'no date' ? 'no date' : `${b} days`}: ${s.buckets[b].n} (${rs(s.buckets[b].rs)})`),
    '',
    'By check:',
    ...s.byCheck.map((c) => `- ${c.label}: ${c.open} open, ${c.escalated} escalated, ${c.marked} marked fixed${c.rs ? `, ${rs(c.rs)}` : ''}${c.oldestDays !== null ? `, oldest ${c.oldestDays} days` : ''}`),
    '',
    hot.length ? `Escalated gaps (${hot.length}):` : 'No escalated gap.',
    ...hot.map((g) => `- ${g.checkLabel} | ${dmy(g.date)} | ${g.days ?? '–'} days | ${g.party ?? '–'} | ${g.ref ?? '–'} | ${g.state === 'STILL_OPEN' ? `marked fixed ("${g.mark?.remark ?? ''}") but still in Tally – ` : ''}${g.text}${g.amount !== null ? ` | ${rs(g.amount)}` : ''}`),
    ...(o.notLoaded.length ? ['', `Not checked (data not loaded): ${o.notLoaded.join(' · ')}`] : []),
    ...(o.steelFrom ? ['', `Steel stock gaps are compared from the opening stock date ${dmy(o.steelFrom)} – older ones are not listed.`] : []),
    '',
    `Open: ${url}`,
    'Entries are corrected in Tally; tick "Fixed in Tally" with a remark on the gap – it clears on the next Tally load.',
  ];
  return { subject, text: lines.join('\n'), summary: s, escalated: hot.length, open: s.open };
}
