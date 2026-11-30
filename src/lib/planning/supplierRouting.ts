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
