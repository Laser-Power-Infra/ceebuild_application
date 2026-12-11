// Factory › Stock list filters (Puja 11-12-2026: "in the all stock tab i want filters"). Pure: the filters come from
// the URL (?sec=&lmin=&lmax=&grp=&ord=&q=), so a filtered list can be shared / bookmarked and Back keeps it; they
// apply on top of the tile chip (?f=). Options are built from the rows of the chip, so a choice never lists nothing.
import { STOCK_GROUPS } from '@/lib/satya/stock';

export interface StockListRow {
  group: string;
  section: string;
  lengthMm: number | null;
  poNumber: string | null;
  markNo: string | null;
  partCode: string | null;
  note: string | null;
  hold?: string | null;
  status?: string | null;
}

export interface StockListQuery {
  sec: string | null;
  lmin: number | null;
  lmax: number | null;
  grp: string | null;
  /** PO no., "FREE" (no order, not on hold) or "HOLD". */
  ord: string | null;
  q: string | null;
  /** "Available only" toggle (Puja 11-12-2026): free stock – no order, not on hold. */
  av: boolean;
}

const str = (v: unknown) => {
  const s = String(v ?? '').trim();
  return s ? s.slice(0, 120) : null;
};
const num = (v: unknown) => {
  const n = Number(String(v ?? '').trim());
  return String(v ?? '').trim() && Number.isFinite(n) && n >= 0 ? Math.round(n) : null;
};

export function parseStockListQuery(sp: Record<string, string | string[] | undefined>): StockListQuery {
  const one = (k: string) => (Array.isArray(sp[k]) ? sp[k]![0] : sp[k]);
  return { sec: str(one('sec')), lmin: num(one('lmin')), lmax: num(one('lmax')), grp: str(one('grp')), ord: str(one('ord')), q: str(one('q')), av: ['1', 'on', 'true'].includes(String(one('av') ?? '')) };
}

export const hasStockListFilter = (q: StockListQuery) => !!(q.sec || q.lmin !== null || q.lmax !== null || q.grp || q.ord || q.q || q.av);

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
    if (q.ord && q.ord !== 'FREE' && q.ord !== 'HOLD' && r.poNumber !== q.ord) return false;
    if (words.length) {
      const hay = [r.section, r.poNumber, r.markNo, r.partCode, r.note, r.hold, r.status, r.lengthMm != null ? String(r.lengthMm) : null].filter(Boolean).join(' ').toUpperCase();
      if (!words.every((w) => hay.includes(w))) return false;
    }
    return true;
  });
}

export function groupLabel(key: string): string {
  return STOCK_GROUPS.find((g) => g.key === key)?.label ?? key;
}

/** Choices for the filter bar, from the rows of the current chip (counts in brackets). */
export function stockListOptions(rows: StockListRow[]) {
  const count = (keys: (string | null)[]) => {
    const m = new Map<string, number>();
    for (const k of keys) if (k) m.set(k, (m.get(k) ?? 0) + 1);
    return [...m.entries()];
  };
  const sections = count(rows.map((r) => r.section)).sort((a, b) => a[0].localeCompare(b[0]));
  const groups = count(rows.map((r) => r.group)).sort((a, b) => STOCK_GROUPS.findIndex((g) => g.key === a[0]) - STOCK_GROUPS.findIndex((g) => g.key === b[0]));
  const orders = count(rows.map((r) => r.poNumber)).sort((a, b) => a[0].localeCompare(b[0]));
  return {
    sections,
    groups: groups.map(([k, n]) => [k, groupLabel(k), n] as const),
    orders,
    free: rows.filter((r) => !r.poNumber && !r.hold).length,
    hold: rows.filter((r) => !!r.hold).length,
  };
}

/** One line for the filter head: "Flat 50x6 · 1000–2000 mm · Ready · free · 'FH-1'". */
export function stockListFilterText(q: StockListQuery): string | null {
  const parts = [
    q.sec,
    q.lmin !== null || q.lmax !== null ? `${q.lmin ?? 0}–${q.lmax ?? '…'} mm` : null,
    q.grp ? groupLabel(q.grp) : null,
    q.av ? 'available only' : null,
    q.ord === 'FREE' ? 'free' : q.ord === 'HOLD' ? 'on hold' : q.ord,
    q.q ? `"${q.q}"` : null,
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : null;
}
