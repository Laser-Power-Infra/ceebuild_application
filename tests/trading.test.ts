import test from 'node:test';
import assert from 'node:assert/strict';
import { isLabourLine, tradingTest } from '../src/lib/orders/trading';

test('trading party: whole word, dotted spelling, any of the texts; no setting = nobody', () => {
  const t = tradingTest('KGN; ABC Traders');
  assert.ok(t('M/s KGN Trading'));
  assert.ok(t(null, 'K.G.N. Trading Co'));
  assert.ok(t('A.B.C. Traders') || t('ABC Traders Pvt Ltd'));
  assert.ok(!t('AKGN Steel', 'KGNX'));
  assert.ok(!tradingTest('')('KGN'));
});

test('labour wording of a purchase line', () => {
  assert.ok(isLabourLine('Unloading charges'));
  assert.ok(isLabourLine(null, 'Job Work Charges'));
  assert.ok(!isLabourLine('GI Pipe 40 NB', 'Purchase GST 18%'));
});
