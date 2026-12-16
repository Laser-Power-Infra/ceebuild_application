import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { OpenLine } from '../src/lib/planning/dailyPlan';
import { parseTypedCut, typedCutPlan, typedCutProblem } from '../src/lib/planning/typedCut';

const L = (key: string, lengthMm: number, open: number, priority = 2): OpenLine => ({ key, orderId: 2, poNumber: 'PO', markNo: key, lengthMm, open, reservedRank: 2, priority, deliveryDue: null, planDate: null, partCode: null });
const S = { kerfMm: 3, endAllowanceMm: 0 };

test('typed cut is read, longest first; other remarks are not a cut', () => {
  assert.deepEqual(parseTypedCut('CUT 2x75 + 3 x 1476'), [1476, 1476, 1476, 75, 75]);
  assert.equal(parseTypedCut('cut as per Satya'), null);
  assert.equal(parseTypedCut('CUT 0x75'), null);
  assert.equal(parseTypedCut(null), null);
});

test('a cut longer than the bar (with kerf) is named', () => {
  assert.equal(typedCutProblem(5780, parseTypedCut('CUT 3x1476+17x75')!, S), null);
  assert.match(String(typedCutProblem(5780, parseTypedCut('CUT 77x75')!, S)), /needs/);
});

test('pieces come from the open balance only, high priority first', () => {
  const r = typedCutPlan(5780, 47, [L('HT-022', 1476, 141), L('R03', 75, 400, 2), L('904', 75, 399, 1)], parseTypedCut('CUT 3x1476+17x75')!, S);
  assert.equal(r.barsUsed, 47);
  assert.equal(r.alloc.get('HT-022'), 141);
  assert.equal(r.alloc.get('904'), 399);
  assert.equal(r.alloc.get('R03'), 400);
  assert.equal(r.pieces, 940);
  const few = typedCutPlan(5780, 5, [L('A', 2210, 3)], [2210, 2210], S);
  assert.equal(few.barsUsed, 2);
  assert.equal(few.barsIdle, 3);
  assert.equal(few.pieces, 3);
});
