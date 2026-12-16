import { test } from 'node:test';
import assert from 'node:assert/strict';
import { barsOnPlans } from '../src/lib/planning/barsOnPlans';

const r = (lengthMm: number, nos: number, received = true) => ({ lengthMm, nos, received });

test('ISMC 75x40: card 5940 x 545 uses 5940 and the 5910 bars, only 106 stay free', () => {
  const plant = [r(5940, 424), r(5910, 227), r(5780, 173), r(4450, 118)];
  const on = barsOnPlans(plant, [{ lengthMm: 5940, bars: 545 }], 40);
  assert.deepEqual(on, [424, 121, 0, 0]);
  assert.equal(plant.reduce((t, p, i) => t + p.nos - on[i], 0) - 173 - 118, 106);
});

test('Flat 50x8: cards on the ordered length (5700 / 5550) take the received 5680 / 5525 bars', () => {
  assert.deepEqual(barsOnPlans([r(5770, 106), r(5680, 70), r(5525, 27)], [{ lengthMm: 5700, bars: 70 }, { lengthMm: 5550, bars: 27 }], 40), [0, 70, 27]);
});

test('exact length first, offcuts and far lengths never taken', () => {
  assert.deepEqual(barsOnPlans([r(6000, 5, false), r(5980, 3, false), r(5800, 9)], [{ lengthMm: 6000, bars: 7 }], 40), [5, 0, 0]);
  assert.deepEqual(barsOnPlans([r(6100, 10)], [{ lengthMm: 6100, bars: 4 }], 40), [4]);
});
