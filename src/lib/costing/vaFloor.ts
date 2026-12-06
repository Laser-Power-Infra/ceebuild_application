// "VA vs floor" (Home tile, Puja 06-12-2026, rule 39): the projected VA of the open orders against their floor.
//   VA % of an order = net / (projected cost + projected interest) x 100 (PO progress: cost to date at actual rates,
//   balance at today's Costing Master rates), the same basis as costing (VA on total cost incl. zinc).
//   Average = value-weighted: total net / total (projected cost + interest) over the open orders with a cost basis.
//   Floor = Costing Master MIN_VA_PCT for orders priced per kg / MT (old rule), VA_FLOOR_PCT for per set / no. / m
//   items (rule 39: 25–30 % first quote, never under 20 %); never constants.
import type { PoProfitRow } from './poProgress';

export interface VaFloors {
  /** Orders whose PO lines are all per kg / MT (Costing Master MIN_VA_PCT). */
  weight: number | null;
  /** Orders with per set / no. / m lines (Costing Master VA_FLOOR_PCT). */
  perSet: number | null;
}

export interface VaBelow {
  row: PoProfitRow;
  floor: number;
}

export interface VaFloorSummary {
  /** Value-weighted VA % of the orders counted; null when none. */
  avgPct: number | null;
  /** Orders counted (open, with a cost basis). */
  counted: number;
  /** Open orders left out: no cost basis yet (no BOM / costing / RM booked). */
  noBasis: number;
  weightOrders: number;
  perSetOrders: number;
  /** Orders whose own VA % is under their floor, worst first. */
  below: VaBelow[];
  floors: VaFloors;
}

export const floorFor = (r: Pick<PoProfitRow, 'weightBasis'>, f: VaFloors): number | null => (r.weightBasis ? f.weight : (f.perSet ?? f.weight));

export function vaFloorSummary(rows: PoProfitRow[], floors: VaFloors): VaFloorSummary {
  const ok = rows.filter((r) => !r.incomplete);
  const net = ok.reduce((a, r) => a + r.net, 0);
  const base = ok.reduce((a, r) => a + r.projectedCost + r.projectedInterest, 0);
  const below: VaBelow[] = [];
  for (const row of ok) {
    const floor = floorFor(row, floors);
    if (floor !== null && row.netPct !== null && row.netPct < floor - 1e-9) below.push({ row, floor });
  }
  below.sort((a, b) => (a.row.netPct ?? 0) - a.floor - ((b.row.netPct ?? 0) - b.floor));
  return {
    avgPct: base > 0 ? (net / base) * 100 : null,
    counted: ok.length,
    noBasis: rows.length - ok.length,
    weightOrders: ok.filter((r) => r.weightBasis).length,
    perSetOrders: ok.filter((r) => !r.weightBasis).length,
    below,
    floors,
  };
}

/** One plain line for the tile, e.g. "Avg VA 34.3% on 12 open orders · floor 20% (set) / 8% (kg) · 2 below floor". */
export function vaFloorLine(s: VaFloorSummary): string {
  const f = s.floors;
  const fl =
    f.perSet !== null && f.weight !== null && f.perSet !== f.weight
      ? `floor ${f.perSet}% (per set) / ${f.weight}% (per kg)`
      : (f.perSet ?? f.weight) !== null
        ? `floor ${f.perSet ?? f.weight}%`
        : 'floor not set in Costing Master';
  const avg = s.avgPct === null ? 'Avg VA –' : `Avg VA ${s.avgPct.toFixed(1)}%`;
  return `${avg} on ${s.counted} open order${s.counted === 1 ? '' : 's'} · ${fl} · ${s.below.length} below floor`;
}
