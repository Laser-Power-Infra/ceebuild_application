import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cellDate, cellNum, choiceValues, columnKind, compareCells, inRange, rowPasses, viewKey } from '../src/lib/ui/tableTools';

test('cell numbers and dates as shown on screens', () => {
  assert.equal(cellNum('₹ 1,23,456'), 123456);
  assert.equal(cellNum('12.5 MT'), 12.5);
  assert.equal(cellNum('8 %'), 8);
  assert.equal(cellNum('ISA 50x50x6'), null);
  assert.equal(cellDate('05-12-2026'), Date.UTC(2026, 11, 5));
  assert.equal(cellDate('2026-12-05'), Date.UTC(2026, 11, 5));
  assert.equal(cellDate('5 Dec 2026'), Date.UTC(2026, 11, 5));
  assert.equal(cellDate('31-13-2026'), null);
});

test('sort: numbers, dates, natural text, blanks last', () => {
  assert.deepEqual(['10', '9', '100'].sort(compareCells), ['9', '10', '100']);
  assert.deepEqual(['05-12-2026', '01-01-2026', '30-11-2026'].sort(compareCells), ['01-01-2026', '30-11-2026', '05-12-2026']);
  assert.deepEqual(['CB-10', '–', 'CB-2'].sort(compareCells), ['CB-2', 'CB-10', '–']);
});

test('column kind decides which filter applies', () => {
  assert.equal(columnKind(['01-12-2026', '02-12-2026', '']), 'date');
  assert.equal(columnKind(['1,200', '30', '4.5 MT']), 'number');
  assert.equal(columnKind(['Open', 'Closed', 'Open', 'Open']), 'choice');
  assert.equal(columnKind(['PO-1', 'PO-2', 'PO-3']), 'text', 'all different = no drop-down');
  assert.deepEqual(choiceValues(['Open', '', 'Closed', 'Open']), ['(blank)', 'Closed', 'Open']);
});

test('row filters, date range, view key', () => {
  assert.ok(rowPasses(['x', 'Open'], { 1: 'Open' }));
  assert.ok(!rowPasses(['x', 'Closed'], { 1: 'Open' }));
  assert.ok(rowPasses(['x', ''], { 1: '(blank)' }));
  assert.ok(rowPasses(['x', 'Closed'], { 1: '' }));
  assert.ok(inRange(null, null, null));
  assert.ok(!inRange(null, 1, null));
  assert.ok(inRange(5, 1, 5));
  assert.equal(viewKey('/orders', [' PO ', 'Status']), 'cb-cols:/orders:po|status');
});
