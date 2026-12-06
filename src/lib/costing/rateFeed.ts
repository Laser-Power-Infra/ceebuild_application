// Item 26 (Puja 30-11-2026): the zinc rate comes from the latest ZINC row of the Google Sheet
// "UIC RM RATE" (owner Samrat, tab "UIC RM RATE"). The server has no Google credentials: n8n reads the
// sheet and posts { item, rate, date, source } to /api/n8n/rm-rate. Pure parsing / decision here
// (tests/zincRateFeed.test.ts); the write is in src/modules/costing/server/rateFeed.ts.

export interface FeedInput {
  item: string;
  rate: number;
  /** yyyy-mm-dd */
  date: string;
  source: string;
}

/** Items the feed may version, and the Costing Master row they go to. */
export type FeedKind = 'ZINC_RATE' | 'RM_INDEX';
export const FEED_ITEMS: { re: RegExp; kind: FeedKind; subject: string; unit: string; min: number; max: number; label: string }[] = [
  // Rs/kg excl. GST; a value outside the band is refused (e.g. a per-MT figure, a typing slip).
  { re: /^\s*(SHG\s+)?ZINC(\s+INGOTS?)?\s*$/i, kind: 'ZINC_RATE', subject: 'DEFAULT', unit: 'Rs/kg', min: 100, max: 1500, label: 'Zinc rate' },
  // Steel rate logic (Puja 06-12-2026): steel market index per family (BigMint daily, else the JPC monthly Kolkata
  // figure typed by Baptu) – item "RM_INDEX CHANNEL" / "INDEX ANGLE", or kind "RM_INDEX" + item "FLAT". Same band as
  // the steel quote check (Rs 35–90/kg).
  ...(['CHANNEL', 'ANGLE', 'FLAT', 'ROD'] as const).map((f) => ({
    re: new RegExp(`^\\s*(RM[_\\s-]?)?INDEX[\\s_:-]+${f}S?\\s*$`, 'i'),
    kind: 'RM_INDEX' as const,
    subject: f,
    unit: 'Rs/kg',
    min: 35,
    max: 90,
    label: `Steel index ${f}`,
  })),
];

const pad = (n: number) => String(n).padStart(2, '0');

/**
 * A sheet date as yyyy-mm-dd: "2026-11-26", "26-11-2026", "26/11/2026", "26.11.26", "26-Nov-2026",
 * or a Google Sheets serial day number (46352). Null when not a date.
 */
export function parseFeedDate(v: unknown): string | null {
  if (typeof v === 'number' || /^\s*\d{5}(\.\d+)?\s*$/.test(String(v ?? ''))) {
    const n = Number(v);
    if (!(n > 30000 && n < 80000)) return null;
    // Sheets / Excel serial: day 0 = 1899-12-30.
    return new Date(Date.UTC(1899, 11, 30) + Math.floor(n) * 86400000).toISOString().slice(0, 10);
  }
  const s = String(v ?? '').trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s].*)?$/);
  let y: number, mo: number, d: number;
  if (m) [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  else if ((m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})$/))) [d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3].length === 2 ? `20${m[3]}` : m[3])];
  else if ((m = s.match(/^(\d{1,2})[-\s/]([A-Za-z]{3})[A-Za-z]*[-\s/,]+(\d{2}|\d{4})$/))) {
    const i = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'].indexOf(m[2].toUpperCase());
    if (i < 0) return null;
    [d, mo, y] = [Number(m[1]), i + 1, Number(m[3].length === 2 ? `20${m[3]}` : m[3])];
  } else return null;
  const iso = `${y}-${pad(mo)}-${pad(d)}`;
  const t = Date.parse(`${iso}T00:00:00Z`);
  return Number.isNaN(t) || new Date(t).toISOString().slice(0, 10) !== iso ? null : iso;
}

/** "Rs 390.00", "390", "4,35,000/MT" (refused later by the band) -> number. */
export function parseFeedRate(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const s = String(v ?? '').replace(/rs\.?|₹|inr|,|\/\s*kg/gi, '').trim();
  return /^\d+(\.\d+)?$/.test(s) ? Number(s) : null;
}

export type FeedCheck = { ok: true; kind: FeedKind; subject: string; unit: string; value: number; date: string; source: string } | { ok: false; error: string };

/** Validate one posted row against the feed rules (`today` yyyy-mm-dd: no future dates). */
export function checkFeed(body: Record<string, unknown>, today: string): FeedCheck {
  const raw = String(body.item ?? '').trim();
  const item = String(body.kind ?? '').trim().toUpperCase() === 'RM_INDEX' && !/INDEX/i.test(raw) ? `RM_INDEX ${raw}` : raw;
  const spec = FEED_ITEMS.find((f) => f.re.test(item));
  if (!spec) return { ok: false, error: `Item "${raw}" is not taken by the RM rate feed (only ZINC, or RM_INDEX CHANNEL / ANGLE / FLAT / ROD).` };
  const value = parseFeedRate(body.rate);
  if (value === null) return { ok: false, error: `Rate "${String(body.rate ?? '')}" is not a number.` };
  if (value < spec.min || value > spec.max) return { ok: false, error: `${spec.label} ${value} is outside Rs ${spec.min}–${spec.max}/kg (must be Rs/kg excl. GST).` };
  const date = parseFeedDate(body.date);
  if (!date) return { ok: false, error: `Date "${String(body.date ?? '')}" is not a date.` };
  if (date > today) return { ok: false, error: `Date ${date} is in the future.` };
  const source = String(body.source ?? '').trim().slice(0, 250) || `${spec.kind === 'RM_INDEX' ? 'Steel index' : 'UIC RM RATE sheet'}, ${date.split('-').reverse().join('-')}`;
  return { ok: true, kind: spec.kind, subject: spec.subject, unit: spec.unit, value: Math.round(value * 100) / 100, date, source };
}

export type FeedDecision = { action: 'CREATE' } | { action: 'DUPLICATE'; id: number } | { action: 'UNCHANGED'; id: number };

/**
 * Idempotency: the same date + value already stored = DUPLICATE; the version in force on that date has
 * the same value = UNCHANGED (no new version when the sheet has not changed); else CREATE a new version.
 */
export function feedDecision(existing: { id: number; value: number; effectiveFrom: string }[], value: number, date: string): FeedDecision {
  const same = existing.find((r) => r.effectiveFrom === date && Math.abs(r.value - value) < 0.005);
  if (same) return { action: 'DUPLICATE', id: same.id };
  const inForce = existing
    .filter((r) => r.effectiveFrom <= date)
    .sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? 1 : a.effectiveFrom > b.effectiveFrom ? -1 : b.id - a.id))[0];
  if (inForce && Math.abs(inForce.value - value) < 0.005 && inForce.effectiveFrom !== date) return { action: 'UNCHANGED', id: inForce.id };
  return { action: 'CREATE' };
}
