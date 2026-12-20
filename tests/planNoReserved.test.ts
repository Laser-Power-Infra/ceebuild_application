import { test } from 'node:test';
import assert from 'node:assert/strict';
import { barsForOrder, reservedOrderOf } from '../src/lib/planning/stockMissing';

test('rule 291: bars reserved for another order are never offered', () => {
  const bars = [
    { lengthMm: 6000, available: 144, source: 'old stock (reserved PO 112)', reservedBy: [{ orderId: 2, nos: 144 }] },
    { lengthMm: 5500, available: 10, source: 'old stock + old stock (reserved X)', reservedBy: [{ orderId: 2, nos: 4 }] },
  ];
  assert.deepEqual(barsForOrder(bars, [], 26).map((b) => [b.lengthMm, b.available]), [[5500, 6]]);
  assert.deepEqual(barsForOrder(bars, [], 2).map((b) => [b.lengthMm, b.available]), [[6000, 144], [5500, 10]]);
  assert.equal(barsForOrder(bars, []).length, 2); // no order given = as before
  assert.equal(reservedOrderOf('IND-2-3'), 2);
  assert.equal(reservedOrderOf('LG-2-1'), null);
});
