import test from 'node:test';
import assert from 'node:assert/strict';
import { buyRateOf, lossOnOld, purchaseDay, scrapValue, skipMove, type OldMove } from '../src/lib/finance/oldMaterial';
import { kvClash } from '../src/lib/drawingmap/voltage';

const m = (x: Partial<OldMove> = {}): OldMove => ({ ref: 'ALLOC:1', date: '2026-12-10', toOrderId: 29, fromOrderId: 5, section: 'FLAT50X6', kg: 100, what: '', how: null, ...x });
test('old material: only orders started from 20-11-2026, never own or newly bought material', () => {
  const F = '2026-11-20';
  assert.equal(skipMove(m(), '2026-11-20', F), null);
  assert.equal(skipMove(m(), '2026-11-19', F), 'STARTED_BEFORE');
  assert.equal(skipMove(m(), null, F), 'NOT_STARTED');
  assert.equal(skipMove(m({ fromOrderId: 29 }), '2026-12-01', F), 'OWN_MATERIAL');
  assert.equal(skipMove(m({ how: 'x (RM receipt RCV-1, 05-12-2026)' }), '2026-12-01', F), 'NEW_PURCHASE');
  assert.equal(skipMove(m({ how: 'x (Tally purchase 12, 05-06-2026)' }), '2026-12-01', F), null);
  assert.equal(purchaseDay('no purchase'), null);
});
test('scrap value moves, the loss stays on the old order', () => {
  assert.equal(scrapValue(100, 32), 3200);
  assert.equal(scrapValue(null, 32), null);
  const rate = buyRateOf([{ kg: 1000, amount: 50000 }, { kg: null, amount: 900 }]);
  assert.equal(rate, 50);
  assert.equal(lossOnOld(100, rate, 32), 1800);
  assert.equal(lossOnOld(100, null, 32), null);
});
test('33 kV drawing never on an 11 kV / LT order', () => {
  assert.ok(kvClash('20 MM STAY SET FOR 33 KV LINE', '11 kV line stay set', 'X'));
  assert.equal(kvClash('16 MM STAY SET FOR LT LINE', '11 kV line stay set', 'X'), null);
  assert.equal(kvClash('stay set', '11 kV line', 'X'), null);
});
