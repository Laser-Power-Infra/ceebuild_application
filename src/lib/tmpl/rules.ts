/**
 * Template partials (WP14, Puja's UI templates rev 1 – FAC-01/02/03, SAT-03/04/05, MGT-01). Pure rules,
 * every threshold is passed in from `tmpl_settings` (never a constant here). Tested in tests/tmplPartials.test.ts.
 */

// ---------------------------------------------------------------- FAC-01 galvanising lot G-nn series

/** "G-" + 7 -> "G-07" (two digits minimum, grows after 99). */
export function formatLotNo(prefix: string, seq: number): string {
  return `${prefix}${String(seq).padStart(2, '0')}`;
}

/**
 * Lot nos for OUT challans without one, in challan date / id order, continuing after the highest existing
 * seq. Only challans dated on / after `from` (yyyy-mm-dd) are numbered (older ones keep the challan no.).
 */
export function assignLotNos(
  challans: { id: number; date: string; direction: string }[],
  existing: { challanId: number; seq: number }[],
  prefix: string,
  from: string,
): { challanId: number; seq: number; lotNo: string }[] {
  const have = new Set(existing.map((e) => e.challanId));
  let seq = existing.reduce((m, e) => Math.max(m, e.seq), 0);
  return challans
    .filter((c) => c.direction === 'OUT' && !have.has(c.id) && c.date >= from)
    .sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id)
    .map((c) => {
      seq += 1;
      return { challanId: c.id, seq, lotNo: formatLotNo(prefix, seq) };
    });
}

// ---------------------------------------------------------------- FAC-01 hold point 4.1 on OUT items

export type MarkQty = Map<string, number>;

export function sumMarks(lines: { markNo: string | null; pieces: number }[]): MarkQty {
  const m: MarkQty = new Map();
  for (const l of lines) {
    const k = String(l.markNo ?? '').trim().toUpperCase();
    if (!k || !(l.pieces > 0)) continue;
    m.set(k, (m.get(k) ?? 0) + l.pieces);
  }
  return m;
}

/**
 * OUT items typed on a challan must stay within the 4.1 release: per mark, pieces on OTHER OUT challans of
 * the order + all items of this challan (existing + new) <= released. Items without a mark are listed as
 * "no mark" (they cannot be checked against a fab-lot release).
 */
export function itemsReleaseShort(released: MarkQty, sentOther: MarkQty, thisChallan: MarkQty): { markNo: string; released: number; sentOther: number; wanted: number }[] {
  const out: { markNo: string; released: number; sentOther: number; wanted: number }[] = [];
  for (const [mark, wanted] of thisChallan) {
    const r = released.get(mark) ?? 0;
    const s = sentOther.get(mark) ?? 0;
    if (s + wanted > r) out.push({ markNo: mark, released: r, sentOther: s, wanted });
  }
  return out;
}

// ---------------------------------------------------------------- FAC-01 flags

/** Zinc sent vs norm (%): red when above the settings tolerance (0.5 % agreed 01-12). */
export function zincVsNorm(sentKg: number | null, normKg: number | null, tolPct: number): { diffPct: number | null; red: boolean } {
  if (sentKg === null || normKg === null || !(normKg > 0)) return { diffPct: null, red: false };
  const diffPct = Math.round(((sentKg - normKg) / normKg) * 10000) / 100;
  return { diffPct, red: diffPct > tolPct };
}

/**
 * Pick-up band: actual zinc pick-up % = (galv - black) / black; outside norm % +/- band (percentage points)
 * is flagged. Returns null pick-up when a weight is missing.
 */
export function pickupBand(blackKg: number | null, galvKg: number | null, normPct: number | null, bandPct: number): { pickupPct: number | null; low: number | null; high: number | null; outside: boolean } {
  if (blackKg === null || galvKg === null || !(blackKg > 0)) return { pickupPct: null, low: null, high: null, outside: false };
  const pickupPct = Math.round(((galvKg - blackKg) / blackKg) * 10000) / 100;
  if (normPct === null) return { pickupPct, low: null, high: null, outside: false };
  const low = Math.round((normPct - bandPct) * 100) / 100;
  const high = Math.round((normPct + bandPct) * 100) / 100;
  return { pickupPct, low, high, outside: pickupPct < low || pickupPct > high };
}

/** Own vehicle trips on a day (OUT + IN challans marked own vehicle) against the settings maximum. */
export function ownTripsCheck(tripsToday: number, maxTrips: number): { trips: number; max: number; over: boolean } {
  return { trips: tripsToday, max: maxTrips, over: maxTrips > 0 && tripsToday > maxTrips };
}

// ---------------------------------------------------------------- FAC-02 heat no. from the TC

const norm = (s: string | null | undefined) => String(s ?? '').toUpperCase().replace(/[\s*×X]+/g, 'X').replace(/[^A-Z0-9.X]/g, '');

/**
 * Heat nos for receipt lots that have none, from the TC heats (AI read or typed): a heat whose section
 * matches the lot's section label / key, else the only heat on the TC. A lot whose section matches several
 * heats is left for the user (ambiguous).
 */
export function heatsForLots(
  lots: { id: number; heatNo: string | null; sectionLabel: string | null; sectionKey: string }[],
  heats: { heatNo: string; sectionLabel: string | null }[],
): { lotId: number; heatNo: string; how: 'SECTION' | 'ONLY_HEAT' }[] {
  const out: { lotId: number; heatNo: string; how: 'SECTION' | 'ONLY_HEAT' }[] = [];
  const hs = heats.filter((h) => h.heatNo);
  for (const l of lots) {
    if (l.heatNo && l.heatNo.trim()) continue;
    const keys = [norm(l.sectionLabel), norm(l.sectionKey)].filter(Boolean);
    const bySection = hs.filter((h) => h.sectionLabel && keys.some((k) => k === norm(h.sectionLabel) || k.includes(norm(h.sectionLabel)) || norm(h.sectionLabel).includes(k)));
    const uniq = [...new Set(bySection.map((h) => h.heatNo))];
    if (uniq.length === 1) out.push({ lotId: l.id, heatNo: uniq[0], how: 'SECTION' });
    else if (!uniq.length && new Set(hs.map((h) => h.heatNo)).size === 1) out.push({ lotId: l.id, heatNo: hs[0].heatNo, how: 'ONLY_HEAT' });
  }
  return out;
}

// ---------------------------------------------------------------- FAC-03 stores indent register

export const INDENT_STATUSES = ['RAISED', 'ORDERED', 'RECEIVED', 'CANCELLED'] as const;
export type IndentStatus = (typeof INDENT_STATUSES)[number];
export const OPEN_INDENT: IndentStatus[] = ['RAISED', 'ORDERED'];

const NEXT: Record<IndentStatus, IndentStatus[]> = { RAISED: ['ORDERED', 'RECEIVED', 'CANCELLED'], ORDERED: ['RECEIVED', 'CANCELLED'], RECEIVED: [], CANCELLED: [] };
export const canMoveIndent = (from: string, to: string) => (NEXT[from as IndentStatus] ?? []).includes(to as IndentStatus);

/** SI-yymm-nnn for the n-th stores indent of a month. */
export function storesIndentNo(date: string, n: number): string {
  return `SI-${date.slice(2, 4)}${date.slice(5, 7)}-${String(n).padStart(3, '0')}`;
}

/** Reorder suggestion less what is already on open stores indents (never below 0). */
export function netOfOpenIndents(suggestQty: number, openIndentQty: number): number {
  return Math.max(0, Math.round((suggestQty - openIndentQty) * 1000) / 1000);
}

/** Days an open indent has been waiting, and overdue when past its required-by date. */
export function indentAge(raisedAt: string, requiredBy: string | null, today: string): { days: number; overdue: boolean } {
  const days = Math.max(0, Math.round((Date.parse(today) - Date.parse(raisedAt.slice(0, 10))) / 86400000));
  return { days, overdue: !!requiredBy && requiredBy < today };
}

// ---------------------------------------------------------------- SAT-03 hourly escalation

/**
 * No hourly entry escalation (template SAT-03): for each due slot of today, machines with no entry; minutes
 * since the slot ended >= satyaMin -> SATYA, >= pujaMin -> PUJA. Returns one item per slot + level.
 */
export function hourlyEscalations(input: {
  nowMinutes: number;
  slots: number[];
  machines: { id: number; code: string }[];
  entered: { machineId: number; hourSlot: number }[];
  satyaMin: number;
  pujaMin: number;
}): { hourSlot: number; level: 'SATYA' | 'PUJA'; missing: string[]; lateMin: number }[] {
  const out: { hourSlot: number; level: 'SATYA' | 'PUJA'; missing: string[]; lateMin: number }[] = [];
  for (const h of input.slots) {
    const late = input.nowMinutes - (h + 1) * 60;
    if (late < input.satyaMin) continue;
    const have = new Set(input.entered.filter((e) => e.hourSlot === h).map((e) => e.machineId));
    const missing = input.machines.filter((m) => !have.has(m.id)).map((m) => m.code);
    if (!missing.length) continue;
    out.push({ hourSlot: h, level: 'SATYA', missing, lateMin: late });
    if (late >= input.pujaMin) out.push({ hourSlot: h, level: 'PUJA', missing, lateMin: late });
  }
  return out;
}

export function escalationText(date: string, e: { hourSlot: number; level: 'SATYA' | 'PUJA'; missing: string[]; lateMin: number }): string {
  const slot = `${String(e.hourSlot).padStart(2, '0')}:00–${String(e.hourSlot + 1).padStart(2, '0')}:00`;
  return [`Ceebuild – hourly entry not done (${e.level === 'PUJA' ? 'to Puja' : 'to Satya'}) ${date} ${slot}, ${e.lateMin} min after the hour`, `No entry for: ${e.missing.join(', ')}`].join('\n');
}

// ---------------------------------------------------------------- SAT-05 open stock line-wise approval

/** Puja's line-wise choice on a pending allocation request: the picked lines are applied, the rest rejected. */
export function splitLines(pendingIds: number[], picked: number[]): { approve: number[]; reject: number[] } {
  const p = new Set(picked);
  return { approve: pendingIds.filter((i) => p.has(i)), reject: pendingIds.filter((i) => !p.has(i)) };
}

// ---------------------------------------------------------------- MGT-01 working-capital snapshots

/** Month-end snapshots: Tally as-on snapshots win; app snapshots (wc_month_snapshots) fill the other months. */
export function mergeSnapshots<T extends { month: string; receivable: number | null; payable: number | null }>(tally: T[], app: T[]): { month: string; receivable: number | null; payable: number | null }[] {
  const m = new Map<string, { month: string; receivable: number | null; payable: number | null }>();
  for (const a of app) m.set(a.month, { month: a.month, receivable: a.receivable, payable: a.payable });
  for (const t of tally) {
    const prev = m.get(t.month);
    m.set(t.month, { month: t.month, receivable: t.receivable ?? prev?.receivable ?? null, payable: t.payable ?? prev?.payable ?? null });
  }
  return [...m.values()].sort((a, b) => a.month.localeCompare(b.month));
}
