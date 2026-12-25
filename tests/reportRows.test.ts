import test from 'node:test';
import assert from 'node:assert/strict';
import { reportGate } from '../src/lib/inspection/reportRows';
test('inspection report only for marks whose production and internal check are complete (rule 364)', () => {
  const g = reportGate([{ markNo: 'A', bomQty: 10, ready: 10, bought: false }, { markNo: 'B', bomQty: 5, ready: 0, bought: false }, { markNo: 'C', bomQty: 6, ready: 4, bought: false }, { markNo: 'N', bomQty: 9, ready: 0, bought: true }]);
  assert.deepEqual([...g.show], ['A', 'C', 'N']);
  assert.deepEqual(g.pending.map((p) => p.markNo), ['B', 'C']);
  assert.equal(g.blocked, false);
  assert.equal(reportGate([{ markNo: 'A', bomQty: 10, ready: 0, bought: false }, { markNo: 'N', bomQty: 9, ready: 0, bought: true }]).blocked, true);
  assert.equal(reportGate([{ markNo: 'N', bomQty: 9, ready: 0, bought: true }]).blocked, false);
});
