/**
 * Open orders by shop stage – share of the total open MT (Puja 06-12-2026). Pure module.
 * Open MT = Σ over live orders with a BOM of (BOM kg − dispatched kg). Each pipeline stage's kg (waiting at that stage,
 * incl. Ready = made, not dispatched) is its share; the rest is "Not in production yet" (steel to buy / receive / cut
 * plan not made). When the stages add up to more than the open MT (e.g. pieces made beyond the BOM), the shares are
 * of the stages' total instead and the result says so.
 */

export interface StageShareIn {
  key: string;
  label: string;
  kg: number;
}

export interface StageShareRow extends StageShareIn {
  pct: number;
}

export interface StageShare {
  openKg: number;
  rows: StageShareRow[];
  /** true = stages total > open MT, shares are of the stages' total. */
  overBom: boolean;
  /** Live orders without a BOM (their MT is not in the chart). */
  noBomOrders: number;
}

export const NOT_STARTED_KEY = 'NOT_STARTED';

export function stageShare(orders: { bomKg: number; dispatchedKg: number }[], stages: StageShareIn[]): StageShare {
  const withBom = orders.filter((o) => o.bomKg > 0);
  const openKg = withBom.reduce((a, o) => a + Math.max(0, o.bomKg - o.dispatchedKg), 0);
  const inStages = stages.reduce((a, s) => a + Math.max(0, s.kg), 0);
  const notStarted = Math.max(0, openKg - inStages);
  const overBom = inStages > openKg;
  const base = overBom ? inStages : openKg;
  const pct = (kg: number) => (base > 0 ? Math.round((kg / base) * 1000) / 10 : 0);
  const rows: StageShareRow[] = [
    { key: NOT_STARTED_KEY, label: 'Not in production yet (steel to buy / receive / plan)', kg: Math.round(notStarted), pct: pct(notStarted) },
    ...stages.map((s) => ({ ...s, kg: Math.round(Math.max(0, s.kg)), pct: pct(Math.max(0, s.kg)) })),
  ];
  return { openKg: Math.round(openKg), rows, overBom, noBomOrders: orders.length - withBom.length };
}
