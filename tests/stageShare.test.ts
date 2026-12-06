import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stageShare, NOT_STARTED_KEY } from '../src/lib/satya/stageShare';

test('stage share: remainder is not in production yet, shares add to 100', () => {
  const s = stageShare(
    [{ bomKg: 10000, dispatchedKg: 2000 }, { bomKg: 2000, dispatchedKg: 0 }, { bomKg: 0, dispatchedKg: 0 }],
    [{ key: 'CUTTING', label: 'Cutting', kg: 3000 }, { key: 'READY', label: 'Ready', kg: 1000 }],
  );
  assert.equal(s.openKg, 10000);
  assert.equal(s.noBomOrders, 1);
  assert.equal(s.overBom, false);
  const ns = s.rows.find((r) => r.key === NOT_STARTED_KEY)!;
  assert.equal(ns.kg, 6000);
  assert.equal(ns.pct, 60);
  assert.equal(s.rows.reduce((a, r) => a + r.pct, 0), 100);
});

test('stage share: stages above open MT are shared over the stages total', () => {
  const s = stageShare([{ bomKg: 1000, dispatchedKg: 0 }], [{ key: 'A', label: 'A', kg: 1500 }, { key: 'B', label: 'B', kg: 500 }]);
  assert.equal(s.overBom, true);
  assert.equal(s.rows[0].kg, 0);
  assert.equal(s.rows[1].pct, 75);
});
