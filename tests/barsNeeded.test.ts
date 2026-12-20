import { test } from 'node:test';
import assert from 'node:assert/strict';
import { barsNeeded } from '../src/lib/stores/barsNeeded';

test('open pieces packed first fit, longest first', () => {
  // 6000 bar, kerf 3: 2 x 2350 per bar (4703) -> 5 pieces need 3 bars
  assert.equal(barsNeeded([{ len: 2350, open: 5 }], 6000, 0, 3, 10), 3);
});
test('no open pieces = no bars needed (surplus)', () => {
  assert.equal(barsNeeded([{ len: 2350, open: 0 }], 6000, 0, 3, 10), 0);
});
test('capped at the row qty', () => {
  assert.equal(barsNeeded([{ len: 3000, open: 40 }], 6100, 0, 3, 4), 4);
});
test('pieces longer than the bar do not count', () => {
  assert.equal(barsNeeded([{ len: 6500, open: 3 }], 6000, 0, 3, 5), 0);
});
