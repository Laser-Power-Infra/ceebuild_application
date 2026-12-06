import { test } from 'node:test';
import assert from 'node:assert/strict';
import { looksLikeLc, ordersNamedIn } from '../src/lib/accounts/lcbg';

test('LC mail: orders named by PO no. / alias, short refs ignored', () => {
  const orders = [
    { id: 1, refs: ['42008150', null] },
    { id: 2, refs: ['AJ24Y-00026', 'CB-SO/12/25-26'] },
    { id: 3, refs: ['123'] },
  ];
  assert.deepEqual(ordersNamedIn('LC against PO No. 4200 8150 dated 01.11.2026 – ref 123', orders), [1]);
  assert.deepEqual(ordersNamedIn('Fwd: LC copy CB SO 12/25-26 and AJ24Y 00026', orders), [2]);
  assert.deepEqual(ordersNamedIn('LC copy', orders), []);
});

test('LC mail: an attachment is an LC only with an LC no. or amount + expiry', () => {
  assert.equal(looksLikeLc({ lcNo: '0123ILC000456' }), true);
  assert.equal(looksLikeLc({ amount: 1323350, expiryDate: '2027-02-28' }), true);
  assert.equal(looksLikeLc({ amount: 1323350 }), false);
  assert.equal(looksLikeLc(null), false);
});
