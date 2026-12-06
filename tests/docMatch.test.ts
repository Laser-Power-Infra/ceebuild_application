import { test } from 'node:test';
import assert from 'node:assert/strict';
import { billCore, findDocKey, sameBill } from '../src/lib/finance/docMatch';

test('bill no. written differently still matches', () => {
  assert.equal(billCore('AS/123/26-27'), '123');
  assert.equal(billCore('CB/2026-27/0045'), '45');
  assert.equal(sameBill('AS/123/26-27', '123', true), true);
  assert.equal(sameBill('AS/123/26-27', '123', false), false);
  assert.equal(sameBill('AS-0123', 'as/0123', false), true);
  assert.equal(sameBill('12', 'X/12', true), false);
});

test('sales invoice ↔ Tally voucher: exact first, else number part within 7 days, only one candidate', () => {
  const c = [
    { key: 'A', no: '45', date: '2026-11-02' },
    { key: 'B', no: 'CB/046/26-27', date: '2026-11-03' },
    { key: 'C', no: '45', date: '2026-01-10' },
  ];
  assert.deepEqual(findDocKey('CB/26-27/045', '2026-11-01', c, new Set()), { key: 'A', how: 'NUMBER_DATE' });
  assert.deepEqual(findDocKey('CB/046/26-27', '2026-11-03', c, new Set()), { key: 'B', how: 'NO' });
  assert.equal(findDocKey('CB/26-27/045', '2026-11-01', c, new Set(['A'])), null);
  assert.equal(findDocKey('CB/26-27/099', '2026-11-01', c, new Set()), null);
});
