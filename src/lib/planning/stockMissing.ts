// "Stock missing" box of the Daily Plan (user 04-12-2026): one row per section + order lot with indent / PO status,
// ordered-to or proposed vendor, filters, default sort and totals. Pure and client-safe.
import { familyOf } from '@/lib/costing/calc';
import { parseWorksOrderNo } from '@/lib/orders/worksOrder';

export type PlanTab = 'PLAN' | 'AWAITING' | 'MISSING';

/** Plan now when a bar is available; else Missing when not indented; else Ordered – awaiting. */
export const planTabOf = (x: { barsAvailable: number; status: SmStatus }): PlanTab => (x.barsAvailable > 0 ? 'PLAN' : x.status === 'NOT_INDENTED' ? 'MISSING' : 'AWAITING');

type OfferBar = { lengthMm: number; available: number; source: string; reservedBy?: { orderId: number; nos: number }[] };

/** Order id of a store reservation "IND-<order>-…", else null. */
export function reservedOrderOf(reservedIndentNo: string | null | undefined): number | null {
  const m = /^IND-(\d+)-/i.exec(String(reservedIndentNo ?? '').trim());
  return m ? Number(m[1]) : null;
}

/** Bars offered for an order line: those whose length was indented for the order; all available bars when the order has
 *  no indent for the section. Puja 20-12-2026 (rule 291): bars reserved for ANOTHER order are never offered – with an
 *  orderId, a length's available count is reduced by the bars reserved for other orders (own reserved bars stay). */
export function barsForOrder<T extends OfferBar>(bars: T[], indentedLengths: number[], orderId?: number | null): T[] {
  const own = (b: T): T => {
    if (orderId == null || !b.reservedBy?.length) return b;
    const others = b.reservedBy.filter((r) => r.orderId !== orderId).reduce((t, r) => t + r.nos, 0);
    return { ...b, available: Math.max(0, b.available - others) };
  };
  const av = bars.map(own).filter((b) => b.available > 0);
  return indentedLengths.length ? av.filter((b) => indentedLengths.includes(b.lengthMm)) : av;
}

/** Lengths offered to an order: its indented bar lengths + measured lengths of lots received against its indent (Puja 10-12-2026). */
export function offerLengths(indented: (number | null | undefined)[], received: (number | null | undefined)[]): number[] {
  return [...new Set([...indented, ...received].filter((x): x is number => typeof x === 'number' && x > 0))].sort((a, b) => b - a);
}

/** Plan-today default: the longest offered bar, bars to cover the open kg (capped by availability). */
export function planPrefill(r: { openKg: number | null; openPieces: number }, offered: { lengthMm: number; available: number }[], kgPerM: number | null): { barLengthMm: number; bars: number } | null {
  const b = [...offered].sort((x, y) => y.lengthMm - x.lengthMm)[0];
  if (!b) return null;
  const perBar = kgPerM ? (kgPerM * b.lengthMm) / 1000 : null;
  const need = perBar && r.openKg ? Math.ceil(r.openKg / perBar) : 1;
  return { barLengthMm: b.lengthMm, bars: Math.max(1, Math.min(b.available, need)) };
}

export type SmStatus = 'NOT_INDENTED' | 'NOT_ORDERED' | 'ORDERED' | 'PARTLY_RECEIVED';
export const SM_STATUS_LABEL: Record<SmStatus, string> = {
  NOT_INDENTED: 'Not indented',
  NOT_ORDERED: 'Indented, not ordered',
  ORDERED: 'Ordered (pending supply)',
  PARTLY_RECEIVED: 'Partly received',
};
export const SM_STATUS_RANK: Record<SmStatus, number> = { NOT_INDENTED: 0, NOT_ORDERED: 1, ORDERED: 2, PARTLY_RECEIVED: 3 };

export const SECTION_TYPES = ['Angle', 'Channel', 'Flat', 'Plate', 'Round', 'Square', 'Pipe', 'Other'] as const;
export type SectionType = (typeof SECTION_TYPES)[number];

/** Section family from its key / label (ISA 50x50x5 → Angle, ISMC 100 → Channel, FLAT 25x3 → Flat …). */
export function sectionType(key: string, label?: string | null): SectionType {
  const fam = familyOf(key);
  const F: Record<string, SectionType> = { ANGLE: 'Angle', CHANNEL: 'Channel', FLAT: 'Flat', PLATE: 'Plate', ROD: 'Round', SQ: 'Square', PIPE: 'Pipe' };
  if (fam && F[fam]) return F[fam];
  const s = `${key} ${label ?? ''}`.toUpperCase();
  if (/\b(PIPE|TUBE|NB|CHS|RHS|SHS)\b|\bPIPE/.test(s)) return 'Pipe';
  if (/\bISA\b|ANGLE|^L\s*\d|\bL\d+X/.test(s)) return 'Angle';
  if (/ISMC|ISJC|ISLC|CHANNEL|\bMC\s*\d/.test(s)) return 'Channel';
  if (/\bSQ|SQUARE/.test(s)) return 'Square';
  if (/\bRD\b|ROUND|\bRB\b|\bROD\b|^Ø|\bDIA\b/.test(s)) return 'Round';
  if (/PLATE|\bPL\b|\bPL\s*\d|CHEQ|\bHR\s*SHEET/.test(s)) return 'Plate';
  if (/FLAT|\bFB\b|\bF\s*\d+X/.test(s)) return 'Flat';
  return 'Other';
}

/** Indent line state → status: no line = not indented; a PO no. / placed order = ordered; received kg = partly received. */
export function smStatus(x: { indented: boolean; ordered: boolean; receivedKg: number }): SmStatus {
  if (!x.indented) return 'NOT_INDENTED';
  if (!x.ordered) return 'NOT_ORDERED';
  return x.receivedKg > 0 ? 'PARTLY_RECEIVED' : 'ORDERED';
}

/**
 * Proposed vendor (supplier routing): a section the route supplier (Aanchal) has quoted → route supplier (all lengths,
 * bars up to 7 m); a section below the split minimum (2 MT, all open orders together) → small-lot purchaser
 * (Pandeyji); otherwise the last vendor for that section in purchase history, else the local purchaser (Avirup).
 */
export function proposedVendor(x: { quoted: boolean; sectionKg: number; lastVendor: string | null }, cfg: { routeSupplier: string; localPurchaser: string; smallLotPurchaser: string; splitMinKg: number }): { vendor: string | null; basis: string } {
  if (x.quoted && cfg.routeSupplier.trim()) return { vendor: cfg.routeSupplier.trim(), basis: 'quoted – all lengths, max 7 m' };
  if (cfg.splitMinKg > 0 && x.sectionKg < cfg.splitMinKg && cfg.smallLotPurchaser.trim()) return { vendor: cfg.smallLotPurchaser.trim(), basis: `below ${cfg.splitMinKg / 1000} MT – local purchase` };
  if (x.lastVendor) return { vendor: x.lastVendor, basis: 'last vendor for this section' };
  if (cfg.localPurchaser.trim()) return { vendor: cfg.localPurchaser.trim(), basis: 'not quoted – local purchase' };
  return { vendor: null, basis: 'no rule applies' };
}

export interface SmRow {
  key: string;
  sectionKey: string;
  section: string;
  type: SectionType;
  orderId: number;
  poNumber: string;
  client: string | null;
  deliveryDue: string | null;
  openPieces: number;
  openKg: number | null;
  reason: 'HAS_BARS' | 'NO_STOCK' | 'ALL_ON_PLANS';
  /** Daily Plan tab: bars to plan from now / indented or ordered, awaiting / no bar and no indent. */
  tab: PlanTab;
  /** Bars of the section available now (store / accepted lots less open plans). */
  bars: { lengthMm: number; available: number; source: string; reservedBy?: { orderId: number; nos: number }[] }[];
  /** Bar lengths indented for this order + section. */
  indentedLengths: number[];
  /** Open piece lengths of this order + section. */
  pieces?: { lengthMm: number; open: number }[];
  /** Plan now: what the bars actually give (nesting, user 05-12-2026). */
  nest?: NestResult | null;
  /** Split row: covered part (Plan now) or balance of a partly covered row. */
  part?: 'COVERED' | 'BALANCE' | null;
  status: SmStatus;
  indentId: number | null;
  indentNo: string | null;
  indentDate: string | null;
  /** Ordered to: vendor + PO no. + PO date (only when a PO exists). */
  orderedTo: { vendor: string | null; poNo: string | null; poDate: string | null } | null;
  /** Proposed vendor (only when not ordered yet); override = Admin's choice. */
  proposed: { vendor: string | null; basis: string; override: boolean } | null;
  expectedDate: string | null;
  receivedKg: number;
}

/** Vendor a row counts under: ordered-to vendor, else proposed. */
export const vendorOf = (r: SmRow): string => r.orderedTo?.vendor ?? r.proposed?.vendor ?? '–';

/** Default order: status (not indented first), then order due date (earliest; none last), then open kg (largest). */
export function smDefaultSort(a: SmRow, b: SmRow): number {
  return (
    SM_STATUS_RANK[a.status] - SM_STATUS_RANK[b.status] ||
    (a.deliveryDue ?? '9999').localeCompare(b.deliveryDue ?? '9999') ||
    (b.openKg ?? 0) - (a.openKg ?? 0) ||
    a.section.localeCompare(b.section)
  );
}

export interface SmFilters {
  orders: number[];
  client: string;
  types: SectionType[];
  statuses: SmStatus[];
  vendors: string[];
  q: string;
}
export const SM_NO_FILTERS: SmFilters = { orders: [], client: '', types: [], statuses: [], vendors: [], q: '' };

export function smFilter(rows: SmRow[], f: SmFilters): SmRow[] {
  const q = f.q.trim().toUpperCase().replace(/\s+/g, '');
  // Rule 241 (Puja 11-12-2026): the factory types the works order no. ("WO-29" = order 29); a typed PO still matches.
  const wo = parseWorksOrderNo(f.q);
  return rows.filter(
    (r) =>
      (!f.orders.length || f.orders.includes(r.orderId)) &&
      (!f.client || r.client === f.client) &&
      (!f.types.length || f.types.includes(r.type)) &&
      (!f.statuses.length || f.statuses.includes(r.status)) &&
      (!f.vendors.length || f.vendors.includes(vendorOf(r))) &&
      (!q || (wo ? r.orderId === wo : `${r.section}${r.sectionKey}${r.poNumber}`.toUpperCase().replace(/\s+/g, '').includes(q))),
  );
}

/** Totals strip: open kg by status group and by vendor (ordered-to / proposed). */
export function smTotals(rows: SmRow[]): { notIndented: number; notOrdered: number; orderedPending: number; byVendor: { vendor: string; kg: number; rows: number; byStatus: Record<SmStatus, number> }[] } {
  const kg = (r: SmRow) => r.openKg ?? 0;
  const sum = (s: SmStatus[]) => Math.round(rows.filter((r) => s.includes(r.status)).reduce((t, r) => t + kg(r), 0));
  const m = new Map<string, { vendor: string; kg: number; rows: number; byStatus: Record<SmStatus, number> }>();
  for (const r of rows) {
    const v = vendorOf(r);
    const e = m.get(v) ?? { vendor: v, kg: 0, rows: 0, byStatus: { NOT_INDENTED: 0, NOT_ORDERED: 0, ORDERED: 0, PARTLY_RECEIVED: 0 } };
    e.kg += kg(r);
    e.rows += 1;
    e.byStatus[r.status] += kg(r);
    m.set(v, e);
  }
  return {
    notIndented: sum(['NOT_INDENTED']),
    notOrdered: sum(['NOT_ORDERED']),
    orderedPending: sum(['ORDERED', 'PARTLY_RECEIVED']),
    byVendor: [...m.values()].map((e) => ({ ...e, kg: Math.round(e.kg) })).sort((a, b) => b.kg - a.kg),
  };
}

// ------------------------------------------------------------- nesting the open pieces into the offered bars (05-12)

export interface NestResult {
  /** Bars used per bar length. */
  bars: { lengthMm: number; used: number }[];
  /** Pieces covered per piece length. */
  pieces: { lengthMm: number; pcs: number }[];
  pcs: number;
  usedMm: number;
  cutLossMm: number;
  /** Remnants ≥ the minimum offcut go to offcut stock (not scrap). */
  remnantMm: number;
  scrapMm: number;
  scrapPct: number | null;
  text: string;
}

/**
 * First-fit decreasing: the longest open pieces first into the offered bars (longest bar first), kerf per cut; a bar is
 * used only if it gives at least one piece. Scrap % = (bar length used − pieces − cut losses − remnants ≥ min offcut)
 * ÷ bar length used.
 */
export function nestPieces(pieces: { lengthMm: number; open: number }[], bars: { lengthMm: number; available: number }[], kerfMm: number, minOffcutMm: number): NestResult {
  const want = pieces.filter((p) => p.open > 0 && p.lengthMm > 0).map((p) => ({ ...p })).sort((a, b) => b.lengthMm - a.lengthMm);
  const stock = bars.filter((b) => b.available > 0 && b.lengthMm > 0).map((b) => ({ ...b })).sort((a, b) => b.lengthMm - a.lengthMm);
  const usedBars = new Map<number, number>();
  const got = new Map<number, number>();
  let usedMm = 0, cutLossMm = 0, remnantMm = 0, scrapMm = 0;
  for (const b of stock) {
    while (b.available > 0 && want.some((p) => p.open > 0 && p.lengthMm <= b.lengthMm)) {
      let left = b.lengthMm;
      let cuts = 0;
      let piecesMm = 0;
      for (const p of want) {
        while (p.open > 0 && left >= p.lengthMm) {
          left -= p.lengthMm;
          piecesMm += p.lengthMm;
          p.open--;
          got.set(p.lengthMm, (got.get(p.lengthMm) ?? 0) + 1);
          if (left > 0) {
            const k = Math.min(kerfMm, left);
            left -= k;
            cuts += k;
          }
        }
      }
      if (!piecesMm) break;
      b.available--;
      usedBars.set(b.lengthMm, (usedBars.get(b.lengthMm) ?? 0) + 1);
      usedMm += b.lengthMm;
      cutLossMm += cuts;
      if (left >= minOffcutMm) remnantMm += left;
      else scrapMm += left;
    }
  }
  const pcs = [...got.values()].reduce((t, n) => t + n, 0);
  const scrapPct = usedMm ? Math.round((1000 * (scrapMm + cutLossMm)) / usedMm) / 10 : null;
  const barTxt = [...usedBars.entries()].map(([l, n]) => `${l} × ${n}`).join(' + ');
  const pcTxt = [...got.entries()].map(([l, n]) => `${n} pcs of ${l}`).join(', ');
  return {
    bars: [...usedBars.entries()].map(([lengthMm, used]) => ({ lengthMm, used })),
    pieces: [...got.entries()].map(([lengthMm, pcs]) => ({ lengthMm, pcs })),
    pcs,
    usedMm,
    cutLossMm,
    remnantMm,
    scrapMm,
    scrapPct,
    text: pcs ? `${barTxt} → ${pcTxt}, scrap ${scrapPct}%` : 'No piece fits the offered bars',
  };
}

export const scrapTone = (pct: number | null): 'green' | 'amber' | 'red' | 'grey' => (pct === null ? 'grey' : pct <= 3 ? 'green' : pct <= 8 ? 'amber' : 'red');
