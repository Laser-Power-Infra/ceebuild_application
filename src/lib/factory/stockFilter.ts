/**
 * One Stock page with filters (Puja 06-12-2026, Factory menu restructure): replaces the six stock views Assigned,
 * Unassigned, Offcuts, Ready, Semi-finished (`/purchase?t=as|un|of|rd|sf`) and Offcut stock (store)
 * (`/planning/store-stock`). The filter lives in the URL (`/factory/stock?f=<key>`), every chip shows its total, the
 * list starts with the shared filter line and ends with a total line. Pure and client-safe.
 */

/** Stock groups of the section list (src/lib/satya/stock.ts STOCK_GROUPS keys). */
export type StockRowGroup = 'CUT_ASSIGNED' | 'READY' | 'FOR_MODIFICATION' | 'CUT_NOT_ASSIGNED' | 'UNCUT_ASSIGNED' | 'UNCUT_FREE';

export interface StockFilter {
  key: string;
  en: string;
  hi: string;
  /** Groups of the section list in this filter; null = the store-stock register (Offcut stock, its own list). */
  groups: StockRowGroup[] | null;
  color: string;
}

/**
 * Puja's 4 boxes (rule 44, asked again 17-12-2026): cut or uncut, for an order or free. Nothing else is a tile: "Ready"
 * is cut stock of an order, "on hold" does not exist, and the store register (add / edit offcuts) is a link, not stock.
 */
export const STOCK_FILTERS: StockFilter[] = [
  { key: 'as', en: 'Uncut · for an order', hi: 'बिना कटा · ऑर्डर का', groups: ['UNCUT_ASSIGNED'], color: '#1d4ed8' },
  { key: 'un', en: 'Uncut · free', hi: 'बिना कटा · फ्री', groups: ['UNCUT_FREE'], color: '#15803d' },
  { key: 'sf', en: 'Cut · for an order', hi: 'कटा · ऑर्डर का', groups: ['CUT_ASSIGNED', 'FOR_MODIFICATION', 'READY'], color: '#7e22ce' },
  { key: 'of', en: 'Cut · free', hi: 'कटा · फ्री', groups: ['CUT_NOT_ASSIGNED'], color: '#475569' },
];

/** The store register's own list (?f=store), opened by a link. */
export const STORE_REGISTER: StockFilter = { key: 'store', en: 'Store register (add / edit offcuts)', hi: 'स्टोर रजिस्टर', groups: null, color: '#92400e' };

/** Offcuts (plain, no work on them) assigned / unassigned, and old stock with work done (rule 301, Puja 22-12-2026). */
export const OFFCUT_VIEW: StockFilter = { key: 'offcut', en: 'Offcuts', hi: 'ऑफकट', groups: null, color: '#475569' };
export const MADE_VIEW: StockFilter = { key: 'made', en: 'Old stock – work done', hi: 'पुराना स्टॉक – काम हो चुका', groups: null, color: '#7e22ce' };

/** Old link values that are part of a box now. */
const OLD_KEYS: Record<string, string> = { rd: 'sf' };

export const STOCK_PAGE = '/factory/stock';

/** The filter of a URL value (unknown = none, i.e. all section-list rows). */
export const stockFilterOf = (key: string | null | undefined): StockFilter | null => {
  const k = OLD_KEYS[key ?? ''] ?? key;
  return [...STOCK_FILTERS, STORE_REGISTER, OFFCUT_VIEW, MADE_VIEW].find((f) => f.key === k) ?? null;
};

/** Link of a filter chip (none = all) + the list anchor. */
export const stockFilterHref = (key: string | null) => (key ? `${STOCK_PAGE}?f=${key}#stock-list` : `${STOCK_PAGE}#stock-list`);

/** Old stock URLs -> the Stock page: `/purchase?t=<key>` and `/planning/store-stock`. */
export function legacyStockHref(path: string, t?: string | null): string | null {
  if (path === '/planning/store-stock') return `${STOCK_PAGE}?f=store`;
  if (path === '/purchase' && t && stockFilterOf(t)) return `${STOCK_PAGE}?f=${t}`;
  return null;
}

export interface StockTotals { kg: number; pcs: number; rows: number; sections: number }

/** Total line of a list (kg, pcs, rows, distinct sections). */
export function stockTotals(rows: { kg: number; pcs: number; section: string }[]): StockTotals {
  return {
    kg: Math.round(rows.reduce((t, r) => t + r.kg, 0) * 1000) / 1000,
    pcs: rows.reduce((t, r) => t + r.pcs, 0),
    rows: rows.length,
    sections: new Set(rows.map((r) => r.section)).size,
  };
}

/** Rows of a filter (none / the store register = every section-list row). */
export function rowsOfFilter<R extends { group: string }>(rows: R[], f: StockFilter | null): R[] {
  if (!f || !f.groups) return rows;
  return rows.filter((r) => (f.groups as string[]).includes(r.group));
}
