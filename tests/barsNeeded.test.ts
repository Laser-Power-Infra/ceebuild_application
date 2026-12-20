import { test } from 'node:test';
import assert from 'node:assert/strict';
import { barsNeeded, scrapOnBar } from '../src/lib/stores/barsNeeded';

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
test('scrap of one bar', () => {
  // 6000 bar, 2 x 2350 + kerf 3 = 4703 used -> 1297 left = 21.6 %
  assert.equal(scrapOnBar([{ len: 2350, open: 5 }], 6000, 0, 3), 21.6);
  // 2 x 3000 on 6010: 6003 used -> 0.1 %
  assert.equal(scrapOnBar([{ len: 3000, open: 4 }], 6010, 0, 3), 0.1);
  assert.equal(scrapOnBar([{ len: 6500, open: 1 }], 6000, 0, 3), null);
});
