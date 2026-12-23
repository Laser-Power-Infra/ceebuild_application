import { test } from 'node:test';
import assert from 'node:assert/strict';
import { jwAiAgree } from '../src/lib/accounts/jwOrderMatch';

// Puja 23-12-2026: AI links a job-work bill only when two readings agree and the rules allow the order.
const orders = new Map([
  [1, { po: 'BW25Y-00006', poDate: '2026-01-10', trading: false }],
  [2, { po: 'AH25Y-00007', poDate: '2026-03-01', trading: false }],
  [3, { po: 'KGN-1', poDate: '2026-01-01', trading: true }],
  [4, { po: 'LATE-1', poDate: '2026-09-01', trading: false }],
]);
const c = [{ orderId: 1 }, { orderId: 2 }, { orderId: 3 }, { orderId: 4 }];
const r = (orderId: number | null) => ({ orderId, why: 'x' });

test('both readings agree on a rule candidate = applied', () => {
  assert.equal(jwAiAgree('2026-05-01', c, orders, r(1), r(1)), null);
});
test('readings differ or cannot tell = not applied', () => {
  assert.match(jwAiAgree('2026-05-01', c, orders, r(1), r(2))!, /differ/);
  assert.match(jwAiAgree('2026-05-01', c, orders, r(null), r(1))!, /cannot tell/);
});
test('order outside the candidates, trading, or PO after the bill = not applied', () => {
  assert.match(jwAiAgree('2026-05-01', [{ orderId: 2 }], orders, r(1), r(1))!, /do not offer/);
  assert.match(jwAiAgree('2026-05-01', c, orders, r(3), r(3))!, /trading/);
  assert.match(jwAiAgree('2026-05-01', c, orders, r(4), r(4))!, /after the bill/);
});
