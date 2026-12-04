import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sampleCheck } from '../src/lib/planning/sampleCheck';

const base = { stdLengthMm: 1500, stdWeightKg: 5.6, lenTolMm: 2, wtTolPct: 2, userResult: 'OK' as const };

test('within tolerance = OK with the working in the text', () => {
  const r = sampleCheck({ ...base, lengthMm: 1501, weightKg: 5.65 });
  assert.equal(r.result, 'OK');
  assert.equal(r.lenDevMm, 1);
  assert.match(r.text, /L 1501 mm \(std 1500, \+1 mm/);
  assert.match(r.text, /W 5\.65 kg/);
});

test('short length (no negative tolerance), over length or weight out = NOT OK', () => {
  assert.equal(sampleCheck({ ...base, lengthMm: 1499, weightKg: 5.6 }).result, 'FAIL');
  assert.equal(sampleCheck({ ...base, lengthMm: 1503, weightKg: 5.6 }).result, 'FAIL');
  assert.equal(sampleCheck({ ...base, lengthMm: 1500, weightKg: 5.9 }).wtOk, false);
  assert.equal(sampleCheck({ ...base, lengthMm: 1500, weightKg: 5.6, userResult: 'FAIL' }).result, 'FAIL');
});

test('no standard / tolerance = recorded, not judged', () => {
  const r = sampleCheck({ lengthMm: 1500, weightKg: 5, stdLengthMm: null, stdWeightKg: null, lenTolMm: null, wtTolPct: null, userResult: 'OK' });
  assert.equal(r.lenOk, null);
  assert.equal(r.result, 'OK');
});

test('weight not weighed at the stage: calculated piece weight shown with its basis', () => {
  const r = sampleCheck({ ...base, lengthMm: 1500, weightKg: null, weightBasis: 'actual 3.75 kg/m at incoming' });
  assert.equal(r.result, 'OK');
  assert.match(r.text, /W 5\.6 kg\/pc \(actual 3\.75 kg\/m at incoming\)/);
});
