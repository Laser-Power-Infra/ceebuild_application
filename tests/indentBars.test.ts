import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fitOnIndentBars, newRmPatterns } from '../src/lib/production/indentBars';

const plan = {
  patterns: [
    { sectionKey: 'C125', lineType: 'CUSTOM', barLengthMm: 6410, count: 3, offcutMm: 7, cuts: [{ markNo: 'AKS-14-17', lengthMm: 3200 }, { markNo: 'AKS-14-17', lengthMm: 3200 }] },
    { sectionKey: 'C125', lineType: 'STANDARD', barLengthMm: 6000, count: 23, offcutMm: 0, cuts: [{ markNo: 'AKS-4-4', lengthMm: 6000 }] },
    { sectionKey: 'C125', lineType: 'STOCK', barLengthMm: 6000, count: 1, offcutMm: 0, cuts: [{ markNo: 'AKS-4-4', lengthMm: 6000 }] },
  ],
};

test('new RM pieces go on the issued indent bars; store patterns are left out', () => {
  const pats = newRmPatterns(plan);
  assert.equal(pats.length, 2);
  const r = fitOnIndentBars([{ markNo: 'AKS-14-17', lengthMm: 3200, qty: 6 }, { markNo: 'AKS-4-4', lengthMm: 6000, qty: 20 }, { markNo: 'X-1', lengthMm: 500, qty: 4 }], pats);
  assert.deepEqual(r.jobs.map((j) => [j.barLengthMm, j.bars, j.lines.map((l) => l.qty).join('+')]), [[6410, 3, '6'], [6000, 20, '20']]);
  assert.deepEqual(r.rest, [{ markNo: 'X-1', lengthMm: 500, qty: 4 }]);
});

test('more pieces than the indent bought: the extra stays on the section job', () => {
  const r = fitOnIndentBars([{ markNo: 'AKS-14-17', lengthMm: 3200, qty: 8 }], newRmPatterns(plan));
  assert.equal(r.jobs[0].bars, 3);
  assert.deepEqual(r.rest, [{ markNo: 'AKS-14-17', lengthMm: 3200, qty: 2 }]);
});
