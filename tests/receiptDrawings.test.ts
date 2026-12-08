import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ordersForPartDrawings, partDrawingsAfterReceiptNote } from '../src/lib/rm/receiptDrawings';

// Backlog 1.9 (09-12-2026): part drawings after an RM receipt – once per order per receipt save.
test('one automatic part-drawing run per order of a receipt save', () => {
  assert.deepEqual(ordersForPartDrawings([531, 533, 531, 538, 533]), [531, 533, 538]);
  assert.deepEqual(ordersForPartDrawings([0, -1, Number.NaN]), []);
});

test('note only when part drawings were generated', () => {
  assert.equal(partDrawingsAfterReceiptNote(0), null);
  assert.equal(partDrawingsAfterReceiptNote(4), '4 part drawing(s) generated automatically (material received).');
});
