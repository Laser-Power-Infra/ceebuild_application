import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sheetAnswerToFeatures, sheetFeaturePrompt } from '../src/lib/fabdrawing/sheetFeatures';

const marks = [
  { markNo: 'R09', lengthMm: 1832 },
  { markNo: 'R14', lengthMm: 437 },
  { markNo: 'R12', lengthMm: 264 },
];

test('sheet features: only dimensioned values are saved, as source DRAWING; unsure = to confirm', () => {
  const plan = sheetAnswerToFeatures(
    {
      marks: [
        { markNo: 'r09', features: [{ kind: 'HOLE', diaMm: 18, count: 2, positionsMm: [50, 1782], offsetMm: 40, face: 'leg A', sure: true }] },
        { markNo: 'R14', blankLengthMm: 452, features: [{ kind: 'BEND', bendAngle: 90, positionsMm: [120], sure: false }] },
        { markNo: 'R99', features: [{ kind: 'HOLE', diaMm: 22, count: 1, positionsMm: [10] }] },
      ],
    },
    marks,
  );
  assert.equal(plan.length, 3);
  const r09 = plan[0];
  assert.equal(r09.features.length, 1);
  assert.equal(r09.features[0].source, 'DRAWING');
  assert.deepEqual(r09.features[0].positionsMm, [50, 1782]);
  assert.equal(r09.features[0].toConfirm, false);
  const r14 = plan[1];
  assert.equal(r14.features[0].toConfirm, true);
  assert.match(r14.features[0].note ?? '', /blank 452 mm/);
  // R12 not on the sheet: reported missing, nothing invented; R99 (not a listed mark) ignored
  assert.equal(plan[2].features.length, 0);
  assert.equal(plan[2].missing, 'mark not found on the sheet');
});

test('sheet features: a feature with nothing dimensioned is dropped; a position beyond the cut length is not saved', () => {
  const plan = sheetAnswerToFeatures(
    { marks: [{ markNo: 'R12', notShown: 'holes shown but not dimensioned', features: [{ kind: 'HOLE' }] }, { markNo: 'R09', features: [{ kind: 'HOLE', diaMm: 18, positionsMm: [2000] }] }] },
    marks,
  );
  const r12 = plan.find((p) => p.markNo === 'R12')!;
  assert.equal(r12.features.length, 0);
  assert.equal(r12.missing, 'holes shown but not dimensioned');
  const r09 = plan.find((p) => p.markNo === 'R09')!;
  assert.equal(r09.features.length, 0);
  assert.equal(r09.errors.length, 1);
});

test('sheet feature prompt lists the marks and forbids invented values', () => {
  const p = sheetFeaturePrompt('EPC-PD-2023-HT-015', [{ markNo: 'R09', description: 'BELTING ANGLE', section: 'L65X65X6', lengthMm: 1832 }]);
  assert.match(p, /R09 \| BELTING ANGLE/);
  assert.match(p, /NEVER invent/);
});
