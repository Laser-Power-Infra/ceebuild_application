// Factory › Stock list filters (Puja 11-12-2026: "in the all stock tab i want filters"). Pure: the filters come from
// the URL (?sec=&lmin=&lmax=&grp=&ord=&q=&sf=&st=&pf=&pt=), so a filtered list can be shared / bookmarked and Back keeps
// it; they apply on top of the tile chip (?f=). Options are built from the rows of the chip, so a choice never lists
// nothing. Date filters (Puja 11-12-2026): "in stock since" (sf / st) and "production entry" (pf / pt), dates from
// src/lib/factory/stockDates.ts – a row without the date is left out while that filter is set.
import { STOCK_GROUPS } from '@/lib/satya/stock';
import { ddmmyyyy } from '@/lib/ui/drill';
import { parseWorksOrderNo, worksOrderNo } from '@/lib/orders/worksOrder';

export interface StockListRow {
  group: string;
  section: string;
  lengthMm: number | null;
  /** Order of the row (rule 241, Puja 11-12-2026: the factory sees the works order no. WO-<id> only). */
  orderId?: number | null;
  poNumber: string | null;
  markNo: string | null;
  partCode: string | null;
  note: string | null;
  hold?: string | null;
  status?: string | null;
  /** YYYY-MM-DD; null = not on record. */
  inStockSince?: string | null;
  /** YYYY-MM-DD; null = not made by a production entry / not on record. */
  lastEntryDate?: string | null;
}

export interface StockListQuery {
  sec: string | null;
  lmin: number | null;
  lmax: number | null;
  grp: string | null;
  /** Works order no. "WO-29" (an old link's PO no. still matches), "FREE" (no order, not on hold) or "HOLD". */
  ord: string | null;
  q: string | null;
  /** "Available only" toggle (Puja 11-12-2026): free stock – no order, not on hold. */
  av: boolean;
  /** In stock since – from / to (YYYY-MM-DD, both days included). */
  sf: string | null;
  st: string | null;
  /** Production entry date – from / to (YYYY-MM-DD, both days included). */
  pf: string | null;
  pt: string | null;
}

const str = (v: unknown) => {
  const s = String(v ?? '').trim();
  return s ? s.slice(0, 120) : null;
};
const num = (v: unknown) => {
  const n = Number(String(v ?? '').trim());
  return String(v ?? '').trim() && Number.isFinite(n) && n >= 0 ? Math.round(n) : null;
};
/** A calendar day from the URL: YYYY-MM-DD (date input) or dd-mm-yyyy; anything else (or 31-02) = no filter. */
export function parseDay(v: unknown): string | null {
  const s = String(v ?? '').trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  const dmy = /^(\d{2})[-/.](\d{2})[-/.](\d{4})$/.exec(s);
  const day = iso ? `${iso[1]}-${iso[2]}-${iso[3]}` : dmy ? `${dmy[3]}-${dmy[2]}-${dmy[1]}` : null;
  if (!day) return null;
  const t = Date.parse(`${day}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === day ? day : null;
}
/** From / to in order (a reversed range is turned round). */
const range = (a: string | null, b: string | null): [string | null, string | null] => (a && b && a > b ? [b, a] : [a, b]);

export function parseStockListQuery(sp: Record<string, string | string[] | undefined>): StockListQuery {
  const one = (k: string) => (Array.isArray(sp[k]) ? sp[k]![0] : sp[k]);
  const [sf, st] = range(parseDay(one('sf')), parseDay(one('st')));
  const [pf, pt] = range(parseDay(one('pf')), parseDay(one('pt')));
  return { sec: str(one('sec')), lmin: num(one('lmin')), lmax: num(one('lmax')), grp: str(one('grp')), ord: str(one('ord')), q: str(one('q')), av: ['1', 'on', 'true'].includes(String(one('av') ?? '')), sf, st, pf, pt };
}

export const hasStockListFilter = (q: StockListQuery) => !!(q.sec || q.lmin !== null || q.lmax !== null || q.grp || q.ord || q.q || q.av || q.sf || q.st || q.pf || q.pt);

/** A date inside from..to (both included); a row without the date is outside while either end is set. */
const inDays = (d: string | null | undefined, from: string | null, to: string | null) => (!from && !to) || (!!d && (!from || d >= from) && (!to || d <= to));

/** The row's order is the one picked: works order no. (WO-29) or – old links – the PO no. */
const isOrder = (r: StockListRow, ord: string) => {
  const wo = parseWorksOrderNo(ord);
  return wo ? r.orderId === wo : r.poNumber === ord;
};

export function filterStockList<R extends StockListRow>(rows: R[], q: StockListQuery): R[] {
  const words = (q.q ?? '').toUpperCase().split(/\s+/).filter(Boolean);
  return rows.filter((r) => {
    if (q.sec && r.section !== q.sec) return false;
    if (q.lmin !== null && (r.lengthMm === null || r.lengthMm < q.lmin)) return false;
    if (q.lmax !== null && (r.lengthMm === null || r.lengthMm > q.lmax)) return false;
    if (q.grp && r.group !== q.grp) return false;
    if (q.av && (r.poNumber || r.hold)) return false;
    if (q.ord === 'FREE' && (r.poNumber || r.hold)) return false;
    if (q.ord === 'HOLD' && !r.hold) return false;
    if (q.ord && q.ord !== 'FREE' && q.ord !== 'HOLD' && !isOrder(r, q.ord)) return false;
    if (!inDays(r.inStockSince, q.sf, q.st)) return false;
    if (!inDays(r.lastEntryDate, q.pf, q.pt)) return false;
    if (words.length) {
      // Words match the works order no. and (typed by someone who knows it) the PO no. – only the WO no. is shown.
      const hay = [r.section, r.orderId ? worksOrderNo(r.orderId) : null, r.poNumber, r.markNo, r.partCode, r.note, r.hold, r.status, r.lengthMm != null ? String(r.lengthMm) : null].filter(Boolean).join(' ').toUpperCase();
      if (!words.every((w) => hay.includes(w))) return false;
    }
    return true;
  });
}

export function groupLabel(key: string): string {
  return STOCK_GROUPS.find((g) => g.key === key)?.label ?? key;
}

/** Rows carrying a date, and the earliest / latest of them (for the date filter labels). */
const dateSpan = (days: (string | null | undefined)[]) => {
  const d = days.filter((x): x is string => !!x).sort();
  return { n: d.length, min: d[0] ?? null, max: d[d.length - 1] ?? null };
};

/** Choices for the filter bar, from the rows of the current chip (counts in brackets). */
export function stockListOptions(rows: StockListRow[]) {
  const count = (keys: (string | null)[]) => {
    const m = new Map<string, number>();
    for (const k of keys) if (k) m.set(k, (m.get(k) ?? 0) + 1);
    return [...m.entries()];
  };
  const sections = count(rows.map((r) => r.section)).sort((a, b) => a[0].localeCompare(b[0]));
  const groups = count(rows.map((r) => r.group)).sort((a, b) => STOCK_GROUPS.findIndex((g) => g.key === a[0]) - STOCK_GROUPS.findIndex((g) => g.key === b[0]));
  // Order choices by works order no. (rule 241), in number order (WO-9 before WO-29).
  const orders = count(rows.map((r) => (r.orderId ? worksOrderNo(r.orderId) : null))).sort((a, b) => (parseWorksOrderNo(a[0]) ?? 0) - (parseWorksOrderNo(b[0]) ?? 0));
  return {
    sections,
    groups: groups.map(([k, n]) => [k, groupLabel(k), n] as const),
    orders,
    free: rows.filter((r) => !r.poNumber && !r.hold).length,
    hold: rows.filter((r) => !!r.hold).length,
    /** Rows with an "in stock since" date / a production entry date, with the earliest and latest. */
    since: dateSpan(rows.map((r) => r.inStockSince)),
    entry: dateSpan(rows.map((r) => r.lastEntryDate)),
  };
}

/** "01-11-2026–30-11-2026", "≥ 01-11-2026", "≤ 30-11-2026" (one day = that day). */
export function dayRangeText(from: string | null, to: string | null): string | null {
  if (from && to) return from === to ? ddmmyyyy(from) : `${ddmmyyyy(from)}–${ddmmyyyy(to)}`;
  if (from) return `≥ ${ddmmyyyy(from)}`;
  if (to) return `≤ ${ddmmyyyy(to)}`;
  return null;
}

/** One line for the filter head: "Flat 50x6 · 1000–2000 mm · Ready · free · in stock since ≥ 01-11-2026 · "FH-1"". */
export function stockListFilterText(q: StockListQuery): string | null {
  const since = dayRangeText(q.sf, q.st);
  const entry = dayRangeText(q.pf, q.pt);
  const parts = [
    q.sec,
    q.lmin !== null || q.lmax !== null ? `${q.lmin ?? 0}–${q.lmax ?? '…'} mm` : null,
    q.grp ? groupLabel(q.grp) : null,
    q.av ? 'available only' : null,
    // An old link's PO no. is never echoed on the factory screen (rule 241): "one order".
    q.ord === 'FREE' ? 'free' : q.ord === 'HOLD' ? 'on hold' : q.ord ? (parseWorksOrderNo(q.ord) ? worksOrderNo(parseWorksOrderNo(q.ord)) : 'one order') : null,
    since ? `in stock since ${since}` : null,
    entry ? `production entry ${entry}` : null,
    q.q ? `"${q.q}"` : null,
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : null;
}
