import { test } from 'node:test';
import assert from 'node:assert/strict';
import { settleChosen } from '../src/lib/stores/holdOff';

const p = (id: number, markNo: string, sourceMm: number, needMm: number, pcs: number, bomPieceId: number | null = null) => ({ id, orderId: 9, markNo, bomPieceId, sourceMm, needMm, pcs });

test('chosen pieces: long enough and still needed = to the order; short or not needed = free with the reason', () => {
  const r = settleChosen(
    [p(10, 'B2', 1870, 1870, 10), p(12, 'A3', 2324, 2340, 1), p(13, 'b2 ', 1870, 1870, 5), p(14, 'X', 100, 100, 1)],
    [{ orderId: 9, bomPieceId: 1, markNo: 'B2', lengthMm: 1870, open: 12 }, { orderId: 9, bomPieceId: 2, markNo: 'A3', lengthMm: 2340, open: 50 }],
  );
  assert.deepEqual(r.toOrder.map((x) => x.id), [10]);
  assert.deepEqual(r.toFree.map((x) => x.id), [12, 13, 14]);
  assert.match(r.toFree[0].why, /^16 mm short/);
  assert.match(r.toFree[1].why, /needs only 2 more/);
});

test('a newer BOM: the same mark is found, its length of today counts', () => {
  const r = settleChosen([p(17, 'DP-1', 2200, 2200, 6, 99)], [{ orderId: 9, bomPieceId: 7, markNo: 'DP-1', lengthMm: 2250, open: 8 }]);
  assert.match(r.toFree[0].why, /^50 mm short/);
  assert.equal(settleChosen([p(17, 'DP-1', 2200, 2200, 6, 99)], [{ orderId: 9, bomPieceId: 7, markNo: 'DP-1', lengthMm: 2200, open: 8 }]).toOrder.length, 1);
});
