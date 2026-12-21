import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canonicalStockKey } from '../src/lib/stores/cutPieceKey';

const M = new Set(['FLAT50X6', 'ISMC100X50', 'ISA50X50X6', 'RB16']);
test('rule 300: bare cut-piece keys matched as their section', () => {
  assert.equal(canonicalStockKey('50X6', M), 'FLAT50X6');
  assert.equal(canonicalStockKey('100X50X6', M), 'ISMC100X50');
  assert.equal(canonicalStockKey('50X50X6', M), 'ISA50X50X6');
  assert.equal(canonicalStockKey('FLAT50X6', M), 'FLAT50X6');
  assert.equal(canonicalStockKey('40X5', M), '40X5'); // not in the master – unchanged
  assert.equal(canonicalStockKey('100X50X6/50X6', M), '100X50X6/50X6');
});
