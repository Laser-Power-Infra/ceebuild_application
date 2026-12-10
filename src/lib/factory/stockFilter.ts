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
  /** Only rows on hold (src/lib/factory/stockFigures.ts); every other group filter leaves them out. */
  hold?: boolean;
}

/** Keys = the old `/purchase?t=` values, so old links map 1:1. */
export const STOCK_FILTERS: StockFilter[] = [
  { key: 'as', en: 'Assigned (uncut, on an order)', hi: 'ऑर्डर पर (बिना कटा)', groups: ['UNCUT_ASSIGNED'], color: '#1d4ed8' },
  { key: 'un', en: 'Unassigned (uncut, free)', hi: 'फ्री (बिना कटा)', groups: ['UNCUT_FREE'], color: '#15803d' },
  { key: 'of', en: 'Offcuts (cut, no order)', hi: 'ऑफकट (बिना ऑर्डर)', groups: ['CUT_NOT_ASSIGNED'], color: '#475569' },
  { key: 'rd', en: 'Ready', hi: 'तैयार', groups: ['READY'], color: '#0f766e' },
  { key: 'sf', en: 'Semi-finished (cut, in process)', hi: 'अधूरा (कटा, काम चालू)', groups: ['CUT_ASSIGNED', 'FOR_MODIFICATION'], color: '#7e22ce' },
  { key: 'store', en: 'Offcut stock (store register)', hi: 'ऑफकट स्टॉक (स्टोर)', groups: null, color: '#92400e' },
  // Fix list 13 (Puja 06-12-2026): not to be cut (wrong material / to return) or proposed for an order – never free.
  // Puja 09-12-2026: a store row reserved to an order can be on hold too (reassign pending / delete pending).
  { key: 'hold', en: 'On hold (not free)', hi: 'होल्ड (फ्री नहीं)', groups: ['UNCUT_FREE', 'CUT_NOT_ASSIGNED', 'UNCUT_ASSIGNED'], color: '#b91c1c', hold: true },
];

export const STOCK_PAGE = '/factory/stock';

/** The filter of a URL value (unknown = none, i.e. all section-list rows). */
export const stockFilterOf = (key: string | null | undefined): StockFilter | null => STOCK_FILTERS.find((f) => f.key === key) ?? null;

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
export function rowsOfFilter<R extends { group: string; hold?: string | null }>(rows: R[], f: StockFilter | null): R[] {
  if (!f || !f.groups) return rows;
  return rows.filter((r) => (f.groups as string[]).includes(r.group) && !!r.hold === !!f.hold);
}
