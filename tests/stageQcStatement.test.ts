import { test } from 'node:test';
import assert from 'node:assert/strict';
import { qcGaps, withSampleStatement, SAMPLE_STATEMENT } from '../src/lib/qa/stageQcStatement';

const d = (s: string) => new Date(`${s}T00:00:00Z`);
const label = (op: string) => ({ CROPPING: 'Cropping', PUNCHING: 'Punching' } as Record<string, string>)[op] ?? op;

test('stage QC statement: pieces made less pieces already accepted, per order · mark · stage', () => {
  const g = qcGaps(
    [
      { orderId: 17, markNo: 'pi', operation: 'PUNCHING', pieces: 300, lastDate: d('2026-12-01') },
      { orderId: 17, markNo: 'PI', operation: 'PUNCHING', pieces: 200, lastDate: d('2026-12-05') },
      { orderId: 17, markNo: 'PI', operation: 'CROPPING', pieces: 500, lastDate: d('2026-11-28') },
      { orderId: 5, markNo: '4P-5', operation: 'CROPPING', pieces: 2, lastDate: d('2026-12-10') },
    ],
    [
      { orderId: 17, markNo: 'PI', stage: 'PUNCHING', accepted: 100 },
      { orderId: 5, markNo: '4P-5', stage: 'CROPPING', accepted: 2 },
    ],
    label,
  );
  assert.deepEqual(g.map((x) => [x.orderId, x.markNo, x.stage, x.pieces]), [[17, 'PI', 'Cropping', 500], [17, 'PI', 'Punching', 400]]);
  assert.equal(g[1].lastDate.toISOString().slice(0, 10), '2026-12-05', 'date of the last entry');
});

test('stage QC statement: the sample text replaces "to be arranged" or is added, never measured values', () => {
  assert.equal(withSampleStatement('Sample check not entered – to be arranged'), SAMPLE_STATEMENT);
  assert.equal(withSampleStatement('old stock'), `old stock · ${SAMPLE_STATEMENT}`);
  assert.equal(withSampleStatement(null), SAMPLE_STATEMENT);
  assert.ok(!/\d+ mm/.test(SAMPLE_STATEMENT), 'no length is invented');
});

test('pre-galvanised material flag on a BOM row (GI pipe bought galvanised)', async () => {
  const { isPreGalvanised, PRE_GALV_KEY } = await import('../src/lib/bom/preGalv');
  assert.equal(isPreGalvanised({ [PRE_GALV_KEY]: true }), true);
  assert.equal(isPreGalvanised({ [PRE_GALV_KEY]: 'true' }), true);
  assert.equal(isPreGalvanised({ Description: 'GI pipe' }), false, 'never from wording');
  assert.equal(isPreGalvanised(null), false);
});
