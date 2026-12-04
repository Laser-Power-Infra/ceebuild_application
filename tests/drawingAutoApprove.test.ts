import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sameGeometry, type DrawingData } from '../src/lib/drawingValidation/data';

const base: DrawingData = { section: 'ISA 50x50x6', lengthMm: 2296, holes: [{ diaMm: 18, positionMm: 40, gaugeMm: 28 }, { diaMm: 18, positionMm: 2256, gaugeMm: 28 }], bends: [] };

test('auto-approval: same approved part geometry matches (section spelling, hole order ignored)', () => {
  assert.equal(sameGeometry(base, { ...base, section: 'isa 50 x 50 x 6', holes: [...base.holes!].reverse() }), true);
});

test('auto-approval: any difference in length, holes or bends is not the same part', () => {
  assert.equal(sameGeometry(base, { ...base, lengthMm: 2300 }), false);
  assert.equal(sameGeometry(base, { ...base, holes: [{ diaMm: 18, positionMm: 40, gaugeMm: 28 }] }), false);
  assert.equal(sameGeometry(base, { ...base, holes: null }), false);
  assert.equal(sameGeometry(base, { ...base, bends: [{ positionMm: 1000, angleDeg: 90 }] }), false);
});
