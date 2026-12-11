import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickLot, remapShares, sameSection, sectionDigits } from '../src/lib/rm/lotRemap';

test('section match by sizes and family', () => {
  assert.equal(sectionDigits('Angle 75x75x6'), '75-75-6');
  assert.ok(sameSection('Angle 75x75x6', 'ISA75X75X6'));
  assert.ok(sameSection('Angle 75x75x6', 'L75X75X6'));
  assert.ok(!sameSection('Angle 75x75x6', 'Angle 75x75x8'));
  assert.ok(!sameSection('Flat 75x6', 'ISA75X75X6'));
});

test('one lot by section + length, else not guessed', () => {
  const lots = [
    { id: 1, section: 'ISA75X75X6', lengthMm: 5000, nos: 84 },
    { id: 2, section: 'ISA75X75X6', lengthMm: 4270, nos: 1 },
    { id: 3, section: 'ISA75X75X6', lengthMm: 5510, nos: 69 },
  ];
  assert.equal(pickLot(lots, { section: 'Angle 75x75x6', lengthMm: 5000 }).lot?.id, 1);
  assert.equal(pickLot(lots, { section: 'Angle 75x75x6', lengthMm: 4700 }).lot, null);
  const two = [...lots, { id: 4, section: 'ISA75X75X6', lengthMm: 5000, nos: 10 }];
  assert.equal(pickLot(two, { section: 'Angle 75x75x6', lengthMm: 5000 }).lot, null);
  assert.equal(pickLot(two, { section: 'Angle 75x75x6', lengthMm: 5000, nos: 84 }).lot?.id, 1);
});

test('all bars to the target; partial takes Free first then the largest share', () => {
  assert.deepEqual(remapShares([{ orderId: 9, bars: 84 }], 84, 29).shares, [{ orderId: 29, bars: 84 }]);
  const p = remapShares([{ orderId: 9, bars: 60 }, { orderId: null, bars: 24 }], 84, 29, 30).shares;
  assert.deepEqual(p.sort((a, b) => String(a.orderId).localeCompare(String(b.orderId))), [{ orderId: 29, bars: 30 }, { orderId: 9, bars: 54 }]);
  assert.equal(remapShares([], 84, 29, 90).error, "bars 90 is more than the lot's 84");
  // Unallocated bars count as Free.
  assert.deepEqual(remapShares([], 84, 29).shares, [{ orderId: 29, bars: 84 }]);
});
