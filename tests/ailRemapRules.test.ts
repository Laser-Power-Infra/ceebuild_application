import { test } from 'node:test';
import assert from 'node:assert/strict';
import { offcutOf, steppedLength, supplyLengthStatus, supplyLengthText } from '../src/lib/rm/supplyLength';

test('Aanchal 06-12: length step, over length and offcut', () => {
  // 5496 mm ordered, supplied in 100 mm steps: 5510 = OK (5500 + 10 within +20)
  assert.equal(steppedLength(5496, 100), 5500);
  assert.equal(supplyLengthStatus(5496, 5510, 20, 100).status, 'OK');
  assert.equal(supplyLengthStatus(5496, 5490, 20, 100).status, 'SHORT');
  // 5000 mm bars on the 4700 mm line: Over length +300 mm (not Short)
  const v = supplyLengthStatus(4700, 5000, 30, 100);
  assert.equal(v.status, 'OVER_TOL');
  assert.equal(supplyLengthText(v), 'Over length +300 mm');
  // offcut 300 mm × 84 = 25.2 m ≈ 171 kg at 6.8 kg/m
  const o = offcutOf({ orderedMm: 4700, measuredMm: 5000, nos: 84, kgPerM: 6.8 });
  assert.equal(o.metres, 25.2);
  assert.equal(Math.round(o.kg!), 171);
  // Flat 50x8 5550 against 5522 is within the step + tolerance
  assert.equal(supplyLengthStatus(5522, 5550, 20, 100).status, 'OK');
});
