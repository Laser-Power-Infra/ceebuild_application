// Supplier routing of new RM indent lines (Puja consolidated list 30-11-2026). Pure: no I/O.
//  - A section the route supplier (Aanchal) has quoted goes to it, for all lengths, at its dated
//    quote rate (Costing Master: RM_RATE, rate type QUOTE, that supplier; size row or family row,
//    the latest dated on or before the indent date wins, size before family on the same date).
//  - Sections it has not quoted: "Local purchase – <purchaser> (rate awaited)".
//  - Blocked suppliers (Sanjay Steel) are never routed to.
// Names come from plan_settings (rmRouteSupplier / rmLocalPurchaser / rmBlockedSuppliers).
import { familyOf } from '@/lib/costing/calc';
import { NOT_ORDERED, sameSupplier, type OrderedTo } from './indentView';

export interface RoutingConfig {
  routeSupplier: string;
  localPurchaser: string;
  /** Comma-separated. */
  blockedSuppliers: string;
}

export interface RoutingQuote {
  id: number;
  kind: string;
  rateType: string | null;
  supplier: string | null;
  subject: string;
  value: number;
  /** yyyy-mm-dd */
  effectiveFrom: string;
}

const dmy = (ymd: string) => ymd.split('-').reverse().join('-');

export const blockedList = (cfg: Pick<RoutingConfig, 'blockedSuppliers'>) =>
  cfg.blockedSuppliers
    .split(/[,;\n]/)
    .map((s) => s.trim())
    .filter(Boolean);

export const isBlockedSupplier = (name: string | null, cfg: Pick<RoutingConfig, 'blockedSuppliers'>) => !!name && blockedList(cfg).some((b) => sameSupplier(b, name));

/** The route supplier's quote that applies to a section on a date (null = not quoted). */
export function routeQuote(sectionKey: string, quotes: RoutingQuote[], cfg: RoutingConfig, date: string): RoutingQuote | null {
  const sup = cfg.routeSupplier.trim();
  if (!sup || isBlockedSupplier(sup, cfg)) return null;
  const key = sectionKey.toUpperCase();
  const fam = familyOf(key);
  const hits = quotes.filter(
    (q) =>
      q.kind === 'RM_RATE' &&
      q.rateType === 'QUOTE' &&
      sameSupplier(q.supplier, sup) &&
      q.effectiveFrom <= date &&
      (q.subject.toUpperCase() === key || (fam !== null && q.subject.toUpperCase() === fam)),
  );
  hits.sort((a, b) => (a.effectiveFrom !== b.effectiveFrom ? (a.effectiveFrom < b.effectiveFrom ? 1 : -1) : Number(b.subject.toUpperCase() === key) - Number(a.subject.toUpperCase() === key) || b.id - a.id));
  return hits[0] ?? null;
}

/** "Ordered to" for a NEW indent line of this section. Routing off (no route supplier) = not ordered. */
export function routeIndentLine(sectionKey: string, quotes: RoutingQuote[], cfg: RoutingConfig, date: string): OrderedTo {
  const sup = cfg.routeSupplier.trim();
  if (!sup) return NOT_ORDERED;
  const q = routeQuote(sectionKey, quotes, cfg, date);
  if (q) return { ...NOT_ORDERED, kind: 'SUPPLIER', name: sup, rate: q.value, note: `routed by rule – quote ${dmy(q.effectiveFrom)}, PO to be placed` };
  const local = cfg.localPurchaser.trim();
  return local ? { ...NOT_ORDERED, kind: 'LOCAL_PURCHASE', name: local, note: 'rate awaited' } : NOT_ORDERED;
}

/** Only lines still "Not yet ordered" are routed; marked lines are left as they are. */
export function routeLines<T extends { sectionKey: string; ordered?: OrderedTo | null }>(lines: T[], quotes: RoutingQuote[], cfg: RoutingConfig, date: string): (T & { ordered: OrderedTo })[] {
  return lines.map((l) => (l.ordered && l.ordered.kind !== 'NOT_ORDERED' ? { ...l, ordered: l.ordered } : { ...l, ordered: routeIndentLine(l.sectionKey, quotes, cfg, date) }));
}

// ------------------------------------------------------------- Purchase split at 2 MT (rev 4 §5)
// Per indent, a section whose total (all lengths) is >= splitMinKg goes the normal route above
// (route supplier if quoted, else local purchaser). A smaller section is HELD ("Held – below 2 MT")
// until its cumulative requirement (this indent + lines of the same section still held on other
// open indents) crosses splitMinKg; then all of it is bought locally by smallLotPurchaser (Pandeyji).

export interface SplitConfig {
  /** 0 = split off (every section routed as before). */
  splitMinKg: number;
  smallLotPurchaser: string;
}

const kgTxt = (kg: number) => `${Math.round(kg).toLocaleString('en-IN')} kg`;

/** Section totals (kg) of an indent's lines. */
export function sectionTotals(lines: { sectionKey: string; wtKg: number }[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const l of lines) m.set(l.sectionKey.toUpperCase(), (m.get(l.sectionKey.toUpperCase()) ?? 0) + l.wtKg);
  return m;
}

export interface SplitResult {
  /** "Ordered to" per input line, same order. */
  routed: OrderedTo[];
  /** Sections whose held lines on other indents are now released to the small-lot purchaser. */
  release: { sectionKey: string; cumulativeKg: number; ordered: OrderedTo }[];
}

/**
 * Route a new indent's lines with the 2 MT purchase split.
 * heldElsewhereKg: per section (upper-case key), kg of lines still HELD on other open indents.
 */
export function routeWithSplit(
  lines: { sectionKey: string; wtKg: number }[],
  quotes: RoutingQuote[],
  cfg: RoutingConfig,
  split: SplitConfig,
  date: string,
  heldElsewhereKg: Map<string, number> = new Map(),
): SplitResult {
  const totals = sectionTotals(lines);
  const min = split.splitMinKg;
  const small = split.smallLotPurchaser.trim();
  const decided = new Map<string, OrderedTo>();
  const release: SplitResult['release'] = [];
  for (const [key, kg] of totals) {
    if (!(min > 0) || kg >= min) continue; // normal routing
    const cum = kg + (heldElsewhereKg.get(key) ?? 0);
    if (cum >= min && small) {
      const o: OrderedTo = { ...NOT_ORDERED, kind: 'LOCAL_PURCHASE', name: small, note: `below ${min / 1000} MT – cumulative ${kgTxt(cum)} crossed ${min / 1000} MT, rate awaited` };
      decided.set(key, o);
      if ((heldElsewhereKg.get(key) ?? 0) > 0) release.push({ sectionKey: key, cumulativeKg: cum, ordered: o });
    } else {
      decided.set(key, { ...NOT_ORDERED, kind: 'HELD', note: `section ${kgTxt(kg)}, cumulative ${kgTxt(cum)} of ${kgTxt(min)}` });
    }
  }
  const routed = lines.map((l) => decided.get(l.sectionKey.toUpperCase()) ?? routeIndentLine(l.sectionKey, quotes, cfg, date));
  return { routed, release };
}
