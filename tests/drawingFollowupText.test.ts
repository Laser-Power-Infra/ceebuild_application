import { test } from 'node:test';
import assert from 'node:assert/strict';
import { drawingFollowupText, gapsToAsk, type GapCheck } from '../src/lib/factory/drawingFollowupText';

test('lists marks by order, tags Arpan, nothing = null', () => {
  assert.equal(drawingFollowupText([], '21-12-2026', '919800000000'), null);
  const t = drawingFollowupText([{ client: 'LCC Engineering', po: '42008150', marks: ['4P-9', '4P-15', 'LA-4', '4P-9'] }], '21-12-2026', '919800000000')!;
  assert.match(t, /^@919800000000 /);
  assert.match(t, /1\. LCC Engineering – PO 42008150: 4P-9, 4P-15, LA-4 \(3\)/);
});

test('before each message: LCC never, drawing on the order = our work, each mark asked once', () => {
  const g = (o: Partial<GapCheck>): GapCheck => ({ client: 'X Ltd', po: 'P1', marks: ['A', 'B'], orderId: 1, filesOnOrder: 0, asked: [], ...o });
  assert.equal(gapsToAsk([g({ client: 'LCC Engineering Pvt Ltd' })], 'LCC,Chelligada').ask.length, 0);
  assert.match(gapsToAsk([g({ filesOnOrder: 2 })], 'LCC').left[0], /to be linked by us: A, B/);
  assert.equal(gapsToAsk([g({ asked: ['A', 'B'] })], 'LCC').ask.length, 0);
  assert.deepEqual(gapsToAsk([g({ asked: ['A'] })], 'LCC').ask[0].marks, ['B']);
});
