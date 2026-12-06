// Costing-page rate banner (Puja 06-12-2026): instead of the long stale-rate text, one line ("N steel rates are
// old – this costing may be wrong. Update rates before sending the offer.") and a collapsed table of ONLY the
// rates this costing uses, the same rate grouped into one row, oldest first. Age limits come from the Costing
// Master kind RATE_AGE_DAYS (OK_DAYS 7 = no flag up to it, RED_DAYS 30 = red over it, amber between); the offer
// PDF is blocked only by a red (> RED_DAYS) rate unless an Admin overrides with a reason.
// Pure functions (no I/O): used by the costing server, the offer gate and the tests.

import { daysBetween, familyOf, normSubject, pickRate, type RateRow, type RateUsed } from './calc';

/** Fallbacks only when the Costing Master has no RATE_AGE_DAYS rows yet (migration not applied). */
export const RATE_AGE_FALLBACK = { okDays: 7, redDays: 30 } as const;

/** Market rates that go out of date (settings such as VA %, credit days, tolerances never age). */
export const AGED_KINDS = new Set(['RM_RATE', 'RM_INDEX', 'ZINC_RATE', 'GALV_RATE', 'GALV_TRANSPORT', 'FAB_RATE', 'PAINT_RATE', 'NB_RATE', 'BOUGHT_OUT', 'WELD_COST']);

export interface RateAgeLimits {
  /** Up to this many days old: no flag. */
  okDays: number;
  /** Older than this: red (blocks the offer PDF unless an Admin overrides). Between: amber. */
  redDays: number;
}

export function rateAgeLimits(rates: RateRow[], date: string): RateAgeLimits {
  const ok = pickRate(rates, 'RATE_AGE_DAYS', 'OK_DAYS', date, false)?.value;
  const red = pickRate(rates, 'RATE_AGE_DAYS', 'RED_DAYS', date, false)?.value;
  return { okDays: ok !== undefined && ok >= 0 ? ok : RATE_AGE_FALLBACK.okDays, redDays: red !== undefined && red > 0 ? red : RATE_AGE_FALLBACK.redDays };
}

export type AgeTone = 'red' | 'amber' | null;
export const ageTone = (days: number, lim: RateAgeLimits): AgeTone => (days > lim.redDays ? 'red' : days > lim.okDays ? 'amber' : null);

export interface RateAgeGroup {
  kind: string;
  /** "Flats 50x6, 50x8, 65x6" / "Zinc rate". */
  label: string;
  subjects: string[];
  value: number;
  unit: string;
  effectiveFrom: string;
  days: number;
  tone: AgeTone;
  /** cost_rates ids behind the row (Update rates filters the Costing Master to them). */
  ids: number[];
}

export interface RateAgeReport {
  limits: RateAgeLimits;
  asOn: string;
  /** Every aged-kind rate the costing uses, grouped, oldest first. */
  groups: RateAgeGroup[];
  /** Rates (not groups) older than okDays / redDays. */
  oldCount: number;
  redCount: number;
  /** One-line banner, null when nothing is older than okDays. */
  banner: string | null;
  tone: AgeTone;
  /** ids of the red rates (the offer gate and the Admin override work on these). */
  redIds: number[];
  /** ids of every used aged-kind rate (Update rates link). */
  ids: number[];
}

const PLURAL: Record<string, string> = { CHANNEL: 'Channels', ANGLE: 'Angles', FLAT: 'Flats', ROD: 'Round bars', PIPE: 'Pipes', PLATE: 'Plates', SQ: 'Square bars', WIRE_MESH: 'Wire mesh' };
const KIND_LABEL: Record<string, string> = {
  RM_INDEX: 'Steel index',
  ZINC_RATE: 'Zinc rate',
  GALV_RATE: 'Galvanising labour',
  GALV_TRANSPORT: 'GI transport',
  FAB_RATE: 'Fabrication',
  PAINT_RATE: 'Painting',
  NB_RATE: 'Nuts & bolts',
  BOUGHT_OUT: 'Bought-out',
  WELD_COST: 'Welding',
};

/** Short display of one subject: FLAT50X6 -> 50x6 (under "Flats"), a family row -> "all sizes". */
function subjectText(kind: string, subject: string): { head: string; part: string } {
  const s = normSubject(subject);
  if (kind === 'RM_RATE') {
    const fam = familyOf(s);
    if (fam) return { head: PLURAL[fam] ?? fam, part: s.replace(/^[A-Z]+/, '').toLowerCase() || s };
    const asFamily = PLURAL[s];
    if (asFamily) return { head: asFamily, part: 'all sizes' };
    return { head: 'Steel', part: s };
  }
  return { head: KIND_LABEL[kind] ?? kind, part: s === 'DEFAULT' ? '' : s };
}

/** dd-mm-yyyy */
export const dmy = (ymd: string) => (/^\d{4}-\d{2}-\d{2}$/.test(ymd) ? ymd.split('-').reverse().join('-') : ymd);

export function rateAgeReport(used: Pick<RateUsed, 'id' | 'kind' | 'subject' | 'value' | 'unit' | 'effectiveFrom'>[], asOn: string, limits: RateAgeLimits): RateAgeReport {
  const seen = new Set<number>();
  const rows = used.filter((r) => AGED_KINDS.has(r.kind) && !seen.has(r.id) && seen.add(r.id));
  // Same kind + value + unit + date = one row.
  const byKey = new Map<string, RateAgeGroup & { parts: Map<string, string[]> }>();
  for (const r of rows) {
    const key = `${r.kind}|${r.value}|${r.unit}|${r.effectiveFrom}`;
    const days = Math.max(0, daysBetween(r.effectiveFrom, asOn));
    const g = byKey.get(key) ?? { kind: r.kind, label: '', subjects: [], value: r.value, unit: r.unit, effectiveFrom: r.effectiveFrom, days, tone: ageTone(days, limits), ids: [], parts: new Map<string, string[]>() };
    g.subjects.push(normSubject(r.subject));
    g.ids.push(r.id);
    const t = subjectText(r.kind, r.subject);
    g.parts.set(t.head, [...(g.parts.get(t.head) ?? []), t.part].filter(Boolean));
    byKey.set(key, g);
  }
  const groups: RateAgeGroup[] = [...byKey.values()]
    .map(({ parts, ...g }) => ({ ...g, label: [...parts.entries()].map(([h, ps]) => (ps.length ? `${h} ${[...new Set(ps)].sort().join(', ')}` : h)).join('; ') }))
    .sort((a, b) => b.days - a.days || a.label.localeCompare(b.label));
  const ages = rows.map((r) => ({ r, tone: ageTone(Math.max(0, daysBetween(r.effectiveFrom, asOn)), limits) }));
  const old = ages.filter((x) => x.tone);
  const red = ages.filter((x) => x.tone === 'red');
  const allSteel = old.length > 0 && old.every((x) => x.r.kind === 'RM_RATE' || x.r.kind === 'RM_INDEX');
  const banner = old.length
    ? `${old.length} ${allSteel ? 'steel ' : ''}rate${old.length === 1 ? ' is' : 's are'} old – this costing may be wrong. Update rates before sending the offer.`
    : null;
  return {
    limits,
    asOn,
    groups,
    oldCount: old.length,
    redCount: red.length,
    banner,
    tone: red.length ? 'red' : old.length ? 'amber' : null,
    redIds: red.map((x) => x.r.id).sort((a, b) => a - b),
    ids: rows.map((r) => r.id).sort((a, b) => a - b),
  };
}

/**
 * Offer PDF gate: blocked when a used rate is older than RED_DAYS, unless an Admin override (reason) covers
 * every red rate (an override is given for the red rates of that moment; a new red rate needs a new one).
 */
export function rateAgeGate(report: Pick<RateAgeReport, 'redIds' | 'redCount' | 'limits' | 'groups'>, override: { rateIds: number[] } | null): { ok: boolean; reason: string | null; overridden: boolean } {
  if (!report.redIds.length) return { ok: true, reason: null, overridden: false };
  const covered = !!override && report.redIds.every((id) => override.rateIds.includes(id));
  if (covered) return { ok: true, reason: null, overridden: true };
  const reds = report.groups.filter((g) => g.tone === 'red');
  return {
    ok: false,
    overridden: false,
    reason: `${report.redCount} rate(s) older than ${report.limits.redDays} days: ${reds.slice(0, 4).map((g) => `${g.label} (${g.days} d)`).join('; ')}${reds.length > 4 ? ' …' : ''} – update the rates and re-cost, or an Admin overrides with a reason`,
  };
}
