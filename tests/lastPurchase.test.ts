import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isPerPieceUnit, lineRate, purchaseWords } from '../src/lib/costing/lastPurchase';

test('last purchase: search words, per-piece units, rate or amount / qty', () => {
  assert.deepEqual(purchaseWords('33KV Danger Board complete with bolts'), ['33KV', 'DANGER', 'BOARD', 'BOLTS']);
  assert.deepEqual(purchaseWords(' - '), []);
  for (const u of ['Nos', 'NO.', 'Pcs', 'SET', 'sets', 'each']) assert.ok(isPerPieceUnit(u), u);
  for (const u of ['KG', 'MT', 'Mtr', null]) assert.ok(!isPerPieceUnit(u), String(u));
  assert.equal(lineRate(212.5, null, null), 212.5);
  assert.equal(lineRate(null, 4250, 20), 212.5);
  assert.equal(lineRate(null, 4250, 0), null);
});
