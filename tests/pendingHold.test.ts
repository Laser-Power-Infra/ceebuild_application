import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lessAsked } from '../src/lib/rm/pendingHold';

const row = (id: number, qty: number, reservedIndentNo: string | null = null) => ({ id, qty, reservedIndentNo });

test('bars asked by a pending allocation are not planned for another order', () => {
  assert.deepEqual(lessAsked([row(6, 7), row(7, 3)], new Map([[6, 5]])), [row(6, 2), row(7, 3)]);
  assert.deepEqual(lessAsked([row(6, 7)], new Map([[6, 7]])), []);
});

test('a row already reserved to an order stays as it is', () => {
  assert.deepEqual(lessAsked([row(6, 7, 'IND-2-4')], new Map([[6, 7]])), [row(6, 7, 'IND-2-4')]);
});
