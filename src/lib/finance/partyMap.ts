/**
 * Tally party name ↔ app party (Puja 06-12-2026, owned by Accounts): "Name matches that are exact or near-exact (same
 * GSTIN) auto-link and are recorded. Only unclear ones wait for Accounts to confirm." Pure.
 *
 * Auto-link only when it is certain:
 *  - AUTO_GSTIN: the Tally party's GSTIN equals the GSTIN of exactly one app party (names may differ in spelling);
 *  - AUTO_EXACT: the normalised name (M/s, Pvt, Ltd, Limited, punctuation … dropped) equals exactly one app party and
 *    no GSTIN contradicts it.
 * Everything else is PENDING for Accounts, with up to 3 suggestions (word overlap). Accounts' own decisions
 * (CONFIRMED / NOT_IN_APP) are never overwritten by a later auto run.
 */

export type MapStatus = 'AUTO_EXACT' | 'AUTO_GSTIN' | 'AUTO_SIMILAR' | 'CONFIRMED' | 'PENDING' | 'NOT_IN_APP';
export const MAP_STATUS_LABEL: Record<MapStatus, string> = {
  AUTO_EXACT: 'Auto – same name',
  AUTO_GSTIN: 'Auto – same GSTIN',
  AUTO_SIMILAR: 'Auto – same as a name Accounts fixed',
  CONFIRMED: 'Confirmed by Accounts',
  PENDING: 'To confirm',
  NOT_IN_APP: 'Not an app party',
};
/** Statuses whose link is used by the gap checks. */
export const LINKED: MapStatus[] = ['AUTO_EXACT', 'AUTO_GSTIN', 'AUTO_SIMILAR', 'CONFIRMED'];

export interface AppParty {
  name: string;
  partyId: number | null;
  gstin: string | null;
  /** Where the name comes from: vendor / customer master, alias, order client. */
  source: string;
}
export interface TallyParty {
  name: string;
  gstin: string | null;
  sources: string[];
}
export interface Candidate {
  name: string;
  partyId: number | null;
  score: number;
}
export interface LinkResult {
  status: 'AUTO_EXACT' | 'AUTO_GSTIN' | 'PENDING';
  app: AppParty | null;
  why: string;
  candidates: Candidate[];
}

const STOP = new Set(['M', 'S', 'MS', 'M/S', 'PVT', 'PRIVATE', 'LTD', 'LIMITED', 'LLP', 'CO', 'COMPANY', 'THE', 'AND', 'OF', 'INDIA', 'P']);

export const normGstinStrict = (s: string | null | undefined) => {
  const g = String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return /^\d{2}[A-Z0-9]{13}$/.test(g) ? g : null;
};
export function partyWords(s: string | null | undefined): string[] {
  return String(s ?? '')
    .toUpperCase()
    .replace(/M\/S\.?/g, ' ')
    .replace(/&/g, ' AND ')
    .replace(/[^A-Z0-9]+/g, ' ')
    .split(' ')
    .filter((w) => w && !STOP.has(w));
}
export const partyKey = (s: string | null | undefined) => partyWords(s).join('');

/** Word overlap (Dice) with a small bonus when one name's words all sit in the other. */
export function nameScore(a: string, b: string): number {
  const x = new Set(partyWords(a));
  const y = new Set(partyWords(b));
  if (!x.size || !y.size) return 0;
  let common = 0;
  for (const w of x) if (y.has(w)) common++;
  const dice = (2 * common) / (x.size + y.size);
  const inside = common === Math.min(x.size, y.size) ? 0.15 : 0;
  return Math.round(Math.min(1, dice + inside) * 100) / 100;
}

/** One app party per real party: same master id, else same normalised name. */
function distinct(list: AppParty[]): AppParty[] {
  const m = new Map<string, AppParty>();
  for (const a of list) {
    const k = a.partyId !== null ? `#${a.partyId}` : `N:${partyKey(a.name)}`;
    const cur = m.get(k);
    if (!cur || (!cur.gstin && a.gstin)) m.set(k, a);
  }
  // A name-only entry (order client) that equals a master party's name is the same party.
  const masters = [...m.values()].filter((a) => a.partyId !== null);
  return [...m.values()].filter((a) => a.partyId !== null || !masters.some((p) => partyKey(p.name) === partyKey(a.name)));
}

export function autoLink(t: TallyParty, apps: AppParty[]): LinkResult {
  const g = normGstinStrict(t.gstin);
  const key = partyKey(t.name);
  const candidates = suggest(t.name, apps);
  if (g) {
    const same = distinct(apps.filter((a) => normGstinStrict(a.gstin) === g));
    if (same.length === 1) return { status: 'AUTO_GSTIN', app: same[0], why: `GSTIN ${g} = ${same[0].name}`, candidates };
    if (same.length > 1) return { status: 'PENDING', app: null, why: `GSTIN ${g} is on ${same.length} app parties`, candidates };
  }
  if (key.length >= 3) {
    const exact = distinct(apps.filter((a) => partyKey(a.name) === key));
    if (exact.length === 1) {
      const ag = normGstinStrict(exact[0].gstin);
      if (g && ag && ag !== g) return { status: 'PENDING', app: null, why: `Same name as ${exact[0].name} but GSTIN differs (${g} / ${ag})`, candidates };
      return { status: 'AUTO_EXACT', app: exact[0], why: `Same name as ${exact[0].name}`, candidates };
    }
    if (exact.length > 1) return { status: 'PENDING', app: null, why: `Name fits ${exact.length} app parties`, candidates };
  }
  return { status: 'PENDING', app: null, why: candidates.length ? 'Similar names only' : 'No similar app party', candidates };
}

export function suggest(name: string, apps: AppParty[], n = 3): Candidate[] {
  return distinct(apps)
    .map((a) => ({ name: a.name, partyId: a.partyId, score: nameScore(name, a.name) }))
    .filter((c) => c.score >= 0.5)
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
    .slice(0, n);
}

/** A name Accounts already decided (Confirmed / Not an app party). */
export interface DecidedName {
  tallyName: string;
  tallyGstin: string | null;
  status: 'CONFIRMED' | 'NOT_IN_APP';
  partyId: number | null;
  appName: string | null;
  by: string | null;
}

/**
 * "If one vendor name is fixed by a Tally user then others with similar fixes are auto applied" (Puja 06-12-2026):
 * a name with the same normalised name or the same GSTIN as a name Accounts decided takes that decision. Looser
 * look-alikes never auto-apply (they stay suggestions). Two decisions pointing different ways = no auto.
 */
export function sameAsDecided(t: { name: string; gstin: string | null }, decided: DecidedName[]): DecidedName | null {
  const k = partyKey(t.name);
  const g = normGstinStrict(t.gstin);
  const hits = decided.filter((d) => d.tallyName.trim().toUpperCase() !== t.name.trim().toUpperCase() && ((k.length >= 3 && partyKey(d.tallyName) === k) || (!!g && normGstinStrict(d.tallyGstin) === g)));
  const apps = new Set(hits.map((h) => (h.status === 'NOT_IN_APP' ? 'NA' : `${h.partyId ?? ''}|${h.appName}`)));
  return apps.size === 1 ? hits[0] : null;
}

/** Tally name → app name for the gap checks (linked rows only); unmapped names stay as they are. */
export function resolverOf(rows: { tallyName: string; appName: string | null; status: string }[]): (name: string | null) => string | null {
  const m = new Map<string, string>();
  for (const r of rows) if (r.appName && (LINKED as string[]).includes(r.status)) m.set(r.tallyName.trim().toUpperCase(), r.appName);
  return (name) => (name ? (m.get(name.trim().toUpperCase()) ?? name) : name);
}
