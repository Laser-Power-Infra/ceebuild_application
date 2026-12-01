// Legacy load steps 5–6 (Puja 30-11): item key (mark + section + length) and party alias merge.
// Pure functions – tests/legacyMasters.test.ts.

import { legacyNum } from './sectionWeights';

/** Mark no. as one spelling: upper case, single spaces, no trailing dot ("02-01." -> "02-01"). */
export function normMark(mark: string | null | undefined): string {
  return String(mark ?? '')
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.,]+$/, '')
    .trim();
}

/** S4 "Drg Mark No" without a quantity prefix: "8 SC-1" -> "SC-1" ("33 V", "11 VA-KIT" are kept). */
export function planningMark(mark: string | null | undefined): string {
  const m = normMark(mark);
  const q = m.match(/^\d+\s+([A-Z]+-\d.*)$/);
  return q ? q[1] : m;
}

/** Length in whole mm ("796", "796.0" -> 796); null when not a number ("150x150"). */
export function normLength(v: unknown): number | null {
  const n = legacyNum(v);
  return n === null || n <= 0 ? null : Math.round(n);
}

/**
 * Item master key = mark + section + length (Puja's interconnection key S1 MARK NO + SECTION + LENGTH).
 * A non-numeric length keeps its text so it never merges with a numeric one.
 */
export function itemKey(mark: string | null | undefined, sectionKey: string | null | undefined, length: unknown): string {
  const len = normLength(length);
  const lenText = len !== null ? String(len) : String(length ?? '').toUpperCase().replace(/\s+/g, '');
  return `${normMark(mark)}|${String(sectionKey ?? '').toUpperCase()}|${lenText}`;
}

/** Proposed code CB-0001 … from a running number. */
export const itemCode = (n: number) => `CB-${String(n).padStart(4, '0')}`;

// ---------------------------------------------------------------- party aliases

/** Words that do not identify a party (legal form, filler). */
const NOISE = new Set(['PRIVATE', 'PVT', 'LIMITED', 'LTD', 'CO', 'COMPANY', 'THE', 'AND', 'M/S', 'MS']);
/** State / unit suffixes written after the name: "(ASSAM)", "-JHARKHAND", "- (WB)", "(Unit-I)", "-RENT". */
const SUFFIX = /\s*(?:[-–]\s*)?\(([^)]*)\)\s*$|\s*[-–]\s*\(?([A-Z .]+)\)?\s*$/;

/**
 * Compact identity of a party spelling: "DC POWER PRODUCTS PRIVATE LIMITED" -> "DCPOWERPRODUCTS",
 * "LASER POWER & INFRA PVT. LTD.- (WB)" -> "LASERPOWERINFRA", "Sudharshan Enterprise" -> "SUDHARSHANENTERPRISE".
 * Spelling fixes come from `fixes` (seed file), applied to the compact key.
 */
export function partyKey(name: string | null | undefined, fixes: Record<string, string> = {}): string {
  let s = String(name ?? '').toUpperCase().replace(/\s+/g, ' ').trim();
  if (!s || s === '0' || s === '#N/A') return '';
  for (let i = 0; i < 3; i++) {
    const m = s.match(SUFFIX);
    if (!m || m.index === 0) break;
    s = s.slice(0, m.index).trim();
  }
  const words = s
    .replace(/&/g, ' ')
    .replace(/[^A-Z0-9 ]/g, ' ')
    .split(/\s+/)
    .filter((w) => w && !NOISE.has(w));
  let key = words.join('');
  for (const [from, to] of Object.entries(fixes)) if (key.includes(from)) key = key.replace(from, to);
  return key.replace(/(ENTERPRISES|ENTERPRISE)$/, 'ENTERPRISE');
}

export interface PartySighting {
  name: string;
  /** Galvanising | Re-galvanising | ANIL | Job work | Supplier | Customer */
  type: string;
  source: string;
  rows: number;
}

export interface PartyGroup {
  key: string;
  /** Master name: from the seed `names` (e.g. the client master name), else the most used spelling. */
  name: string;
  types: string[];
  aliases: { alias: string; sources: string[]; rows: number }[];
}

/**
 * One record per party, every spelling an alias. Spellings merge when their compact keys are equal
 * or one is a prefix of the other (at least 3 letters): "SINHA" + "SINHAENTERPRISE",
 * "DCPOWER" + "DCPOWERPRODUCTS".
 */
export function mergeParties(sightings: PartySighting[], fixes: Record<string, string> = {}, names: Record<string, string> = {}): PartyGroup[] {
  const byKey = new Map<string, PartySighting[]>();
  for (const s of sightings) {
    const k = partyKey(s.name, fixes);
    if (!k) continue;
    byKey.set(k, [...(byKey.get(k) ?? []), s]);
  }
  // Longest keys first so a short key joins the longest group it prefixes.
  const keys = [...byKey.keys()].sort((a, b) => b.length - a.length || a.localeCompare(b));
  const root = new Map<string, string>();
  for (const k of keys) {
    const target = k.length >= 3 ? keys.find((o) => o !== k && root.get(o) === o && o.length > k.length && o.startsWith(k)) : undefined;
    root.set(k, target ?? k);
  }
  const groups = new Map<string, PartySighting[]>();
  for (const k of keys) {
    const r = root.get(k)!;
    groups.set(r, [...(groups.get(r) ?? []), ...byKey.get(k)!]);
  }
  return [...groups.entries()]
    .map(([key, list]) => {
      const aliasMap = new Map<string, { alias: string; sources: Set<string>; rows: number }>();
      for (const s of list) {
        const a = s.name.replace(/\s+/g, ' ').trim();
        const e = aliasMap.get(a) ?? { alias: a, sources: new Set<string>(), rows: 0 };
        e.sources.add(s.source);
        e.rows += s.rows;
        aliasMap.set(a, e);
      }
      const aliases = [...aliasMap.values()]
        .map((a) => ({ alias: a.alias, sources: [...a.sources].sort(), rows: a.rows }))
        .sort((a, b) => b.rows - a.rows || b.alias.length - a.alias.length || a.alias.localeCompare(b.alias));
      return { key, name: names[key] ?? aliases[0].alias, types: [...new Set(list.map((s) => s.type))].sort(), aliases };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}
