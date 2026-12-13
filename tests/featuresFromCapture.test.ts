import { test } from 'node:test';
import assert from 'node:assert/strict';
import { captureFeatures, featureMarkKey, holesToFeatures, shopOpsToFeatures } from '../src/lib/drawingCapture/featuresFromCapture';
import { normaliseShopOps } from '../src/lib/drawingCapture/capture';
import { stepsFromFeatures } from '../src/lib/planning/jobSteps';

test('holes: dia needed, position missing = to confirm', () => {
  const f = holesToFeatures([
    { diaMm: 18, nos: 2, positionMm: 50, gaugeMm: 40, face: 'LEG A', purpose: 'M16 bolt' },
    { diaMm: 22, nos: 1, positionMm: null, gaugeMm: null, face: null, purpose: null },
    { diaMm: 0, nos: 1, positionMm: 10, gaugeMm: null, face: null, purpose: null },
  ]);
  assert.equal(f.length, 2);
  assert.deepEqual([f[0].diaMm, f[0].count, f[0].positionsMm, f[0].toConfirm], [18, 2, [50], false]);
  assert.equal(f[1].toConfirm, true);
});

test('shop ops from the AI as data: bend / weld / slot / notch; unclear = to confirm', () => {
  const ops = normaliseShopOps([
    { kind: 'bend', angleDeg: 90, positionMm: 450, count: 2 },
    { kind: 'WELD', weldType: 'fillet', sizeMm: 6, note: 'to SC-1' },
    { kind: 'SLOT', sizeMm: 18, lengthMm: 36, positionMm: 50 },
    { kind: 'NOTCH', sizeMm: 40, lengthMm: 20 },
    { kind: 'BEND', angleDeg: null },
    { kind: 'PAINT' },
  ]);
  assert.equal(ops.length, 5);
  const f = shopOpsToFeatures(ops);
  assert.deepEqual([f[0].kind, f[0].bendAngle, f[0].count, f[0].positionsMm], ['BEND', 90, 2, [450]]);
  assert.deepEqual([f[1].weldType, f[1].weldSize], ['FILLET', 6]);
  assert.deepEqual([f[2].diaMm, f[2].note], [18, '18x36 slot']);
  assert.equal(f[3].kind, 'NOTCH');
  assert.equal(f[4].toConfirm, true);
});

test('job card steps from the read: punching + bending + welding', () => {
  const fs = captureFeatures([{ diaMm: 18, nos: 2, positionMm: 30, gaugeMm: 25, face: 'flat', purpose: null }], normaliseShopOps([{ kind: 'BEND', angleDeg: 90, count: 4 }, { kind: 'WELD', sizeMm: 6 }]));
  const st = stepsFromFeatures('FLAT50X8', true, fs.map((f) => ({ kind: f.kind, count: f.count, positions: f.positionsMm.join(', ') || null, diaMm: f.diaMm, bendAngle: f.bendAngle, weldType: f.weldType, note: f.note })));
  assert.equal(st.hold, null);
  assert.deepEqual(st.steps.map((s) => s.op), ['SHEARING', 'PUNCHING', 'BENDING', 'WELDING']);
});

test('feature mark key: <mark>-<length> only when the mark has two lengths', () => {
  assert.equal(featureMarkKey('r03', 385, new Set([385, 75])), 'R03-385');
  assert.equal(featureMarkKey('R09', 1832, new Set([1832])), 'R09');
});
