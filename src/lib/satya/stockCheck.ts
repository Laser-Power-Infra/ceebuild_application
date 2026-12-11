/**
 * Stock check over everything Management Review counts as "Steel stock now" (Puja 06-12-2026). Pure.
 * Four groups, each row with pcs and kg:
 *   STORE    – store bars and offcuts (counted physically)
 *   ON_ORDER – received steel on orders not yet cut (accepted lots − bars taken by cutting; counted physically)
 *   CUT      – loose cut pieces (counted physically)
 *   AT_PARTY – steel at galvanisers / outside job workers: from the challan balance (or the party's statement),
 *              never counted physically
 *   FAB      – fabricated pieces in process / finished, not yet dispatched (from production entries; book)
 *   SCRAP    – scrap yard not yet sold (scrap entries − scrap sales; book)
 * Tally books only purchases, sales and scrap sales (Puja 06-12-2026: "rest is all stock"), so all six groups are
 * steel stock in Tally until sold.
 * Verified = counted and equal to the book. Unverified rows older than STALE_DAYS (30) are amber.
 */

export type StockGroup = 'STORE' | 'ON_ORDER' | 'CUT' | 'FAB' | 'SCRAP' | 'AT_PARTY';
export const STOCK_GROUP_LABEL: Record<StockGroup, string> = {
  STORE: 'Store bars and offcuts',
  ON_ORDER: 'Received steel on orders – not yet cut',
  CUT: 'Loose cut pieces',
  FAB: 'Fabricated – in process / finished, not dispatched',
  SCRAP: 'Scrap yard – not yet sold',
  AT_PARTY: 'At galvanisers / job workers (challan balance)',
};
export const PHYSICAL_GROUPS: StockGroup[] = ['STORE', 'ON_ORDER', 'CUT'];
export const STALE_DAYS = 30;

export interface StockCheckRow {
  group: StockGroup;
  /** Row key for the count form: STORE:<id> / LOT:<id> / CUT:<id> / PARTY:<name>. */
  key: string;
  section: string;
  lengthMm: number | null;
  pcs: number;
  kg: number;
  /** PO no. + party when the steel is on an order (office screens). */
  onOrder: string | null;
  /** Works order no. (WO-<id>) when the steel is on an order – the factory screens show this, never `onOrder` (rule 241, Puja 11-12-2026). */
  factoryOrder?: string | null;
  location: string | null;
  verified: boolean;
  /** Short count waiting for Head Office (stays in the gap). */
  pendingOut: boolean;
  /** Last count (or statement check) date, YYYY-MM-DD. */
  lastCount: string | null;
  /** Date the stock came in (for the 30-day amber rule). */
  since: string | null;
  note: string | null;
  /** Store row assignment link target (only STORE rows can be assigned here). */
  storeId?: number;
  assignedLabel?: string | null;
}

export interface StockCheckSummary {
  totalKg: number;
  physicalKg: number;
  verifiedKg: number;
  verifiedPct: number | null;
  lastCount: string | null;
  /** Countable rows with a physical count on / after the opening-stock date (0 = no physical check yet). */
  checkedRows: number;
  /** Opening-stock date the counts are taken from (acc_settings STEEL_STOCK_FROM), or null = all counts. */
  stockFrom: string | null;
  groups: Record<StockGroup, { rows: number; pcs: number; kg: number; verifiedKg: number; staleRows: number }>;
  staleRows: number;
  gapRows: number;
  gapPcs: number;
}

const days = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
export const isPhysical = (g: StockGroup) => PHYSICAL_GROUPS.includes(g);
export const isStale = (r: StockCheckRow, today: string) => isPhysical(r.group) && !r.verified && !!r.since && days(r.since, today) > STALE_DAYS;

/** Opening-stock date when acc_settings STEEL_STOCK_FROM is not set (Puja 06-12-2026). */
export const STEEL_STOCK_FROM_DEFAULT = '2026-11-24';

/** acc_settings STEEL_STOCK_FROM text value -> yyyy-mm-dd (the default when blank / not a date). */
export function stockFromSetting(text: string | null | undefined): string {
  const t = String(text ?? '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(t) && !Number.isNaN(Date.parse(t)) ? t : STEEL_STOCK_FROM_DEFAULT;
}

/**
 * Date of a physical count that counts for the stock check: the row was counted and the count is on / after the
 * opening-stock date (a count before the opening stock is not a check of today's stock). Null = not counted.
 */
export function countFrom(counted: boolean, countDate: string | null, stockFrom: string | null): string | null {
  if (!counted || !countDate) return null;
  if (stockFrom && countDate < stockFrom) return null;
  return countDate;
}

/**
 * Verified text for Home / the Stock page (Puja 06-12-2026): "No physical check yet" when no countable row has a
 * count from the opening-stock date – never a misleading "0% verified".
 */
export function verifiedText(s: Pick<StockCheckSummary, 'physicalKg' | 'verifiedPct' | 'checkedRows'>): { text: string; noCheck: boolean } {
  if (!(s.physicalKg > 0)) return { text: 'nothing to count', noCheck: false };
  if (!s.checkedRows) return { text: 'No physical check yet', noCheck: true };
  return { text: `${Math.round(s.verifiedPct ?? 0)}% verified`, noCheck: false };
}

export function summarise(rows: StockCheckRow[], today: string, stockFrom: string | null = null): StockCheckSummary {
  const groups = Object.fromEntries((Object.keys(STOCK_GROUP_LABEL) as StockGroup[]).map((g) => [g, { rows: 0, pcs: 0, kg: 0, verifiedKg: 0, staleRows: 0 }])) as StockCheckSummary['groups'];
  let last: string | null = null;
  let gapRows = 0;
  let gapPcs = 0;
  let checkedRows = 0;
  for (const r0 of rows) {
    // Only counts on / after the opening-stock date count (the view already applies it; kept here for any caller).
    const counted = countFrom(!!r0.lastCount, r0.lastCount, stockFrom);
    const r = stockFrom ? { ...r0, lastCount: counted, verified: r0.verified && !!counted } : r0;
    if (isPhysical(r.group) && r.lastCount) checkedRows++;
    const g = groups[r.group];
    g.rows++;
    g.pcs += r.pcs;
    g.kg += r.kg;
    if (r.verified && isPhysical(r.group)) g.verifiedKg += r.kg;
    if (isStale(r, today)) g.staleRows++;
    if (r.lastCount && isPhysical(r.group) && (!last || r.lastCount > last)) last = r.lastCount;
    if (isPhysical(r.group) && (!r.verified || r.pendingOut)) {
      gapRows++;
      gapPcs += r.pcs;
    }
  }
  const r1 = (n: number) => Math.round(n * 10) / 10;
  for (const g of Object.values(groups)) {
    g.kg = r1(g.kg);
    g.verifiedKg = r1(g.verifiedKg);
  }
  const physicalKg = PHYSICAL_GROUPS.reduce((t, k) => t + groups[k].kg, 0);
  const verifiedKg = PHYSICAL_GROUPS.reduce((t, k) => t + groups[k].verifiedKg, 0);
  const totalKg = physicalKg + groups.FAB.kg + groups.SCRAP.kg + groups.AT_PARTY.kg;
  return {
    totalKg: r1(totalKg),
    physicalKg: r1(physicalKg),
    verifiedKg: r1(verifiedKg),
    verifiedPct: physicalKg > 0 ? Math.round((verifiedKg / physicalKg) * 1000) / 10 : null,
    lastCount: last,
    checkedRows,
    stockFrom,
    groups,
    staleRows: Object.values(groups).reduce((t, g) => t + g.staleRows, 0),
    gapRows,
    gapPcs,
  };
}
