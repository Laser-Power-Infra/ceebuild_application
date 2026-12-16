import test from 'node:test';
import assert from 'node:assert/strict';
import { pieceWeightKg } from '../src/lib/production/pieceWeight';

test('line weight first, else kg/m × length, else unknown – never 0', () => {
  assert.equal(pieceWeightKg(2.5, 2.355, 1000), 2.5);
  assert.equal(pieceWeightKg(null, 2.355, 1000), 2.355);
  assert.equal(pieceWeightKg(0, 2.355, 2000), 4.71);
  assert.equal(pieceWeightKg(null, null, 1000), null);
  assert.equal(pieceWeightKg(null, 2.355, null), null);
});
