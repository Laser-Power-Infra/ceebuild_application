import { test } from 'node:test';
import assert from 'node:assert/strict';
import { vaFloorLine, vaFloorSummary } from '../src/lib/costing/vaFloor';
import { isWeightBasis, type PoProfitRow } from '../src/lib/costing/poProgress';

const row = (id: number, net: number, cost: number, weightBasis: boolean, incomplete = false): PoProfitRow => ({
  orderId: id, poNumber: `PO${id}`, client: 'X', poValue: cost + net, revenue: cost + net, costToDate: 0, etc: cost, projectedCost: cost,
  interestToDate: 0, projectedInterest: 0, net, netPct: (net / cost) * 100, netPerKg: null, quotedVaPct: null, variancePct: null,
  loss: net < 0, belowMinVa: false, costPct: 0, producedPct: 0, galvanisedPct: 0, dispatchedPct: 0, incomplete, weightBasis,
});

test('VA vs floor: value-weighted, floor per order basis, no-basis orders left out', () => {
  const s = vaFloorSummary(
    [row(1, 30, 100, false), row(2, 15, 100, false), row(3, 10, 100, true), row(4, 5, 100, true), row(5, 900, 100, false, true)],
    { weight: 8, perSet: 20 },
  );
  assert.equal(s.counted, 4);
  assert.equal(s.noBasis, 1);
  assert.equal(s.avgPct, 15); // 60 / 400
  assert.deepEqual(s.below.map((b) => [b.row.orderId, b.floor]), [[2, 20], [4, 8]]);
  assert.equal(vaFloorLine(s), 'Avg VA 15.0% on 4 open orders · floor 20% (per set) / 8% (per kg) · 2 below floor');
});

test('VA vs floor: no VA_FLOOR_PCT in the master = MIN_VA_PCT for every order', () => {
  const s = vaFloorSummary([row(1, 10, 100, false)], { weight: 8, perSet: null });
  assert.equal(s.below.length, 0);
  assert.match(vaFloorLine(s), /floor 8%/);
});

test('weight basis = every PO line per kg / MT', () => {
  assert.equal(isWeightBasis(['MT', 'Kg.']), true);
  assert.equal(isWeightBasis(['MT', 'Set']), false);
  assert.equal(isWeightBasis([]), false);
});
