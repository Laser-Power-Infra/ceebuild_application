import { test } from 'node:test';
import assert from 'node:assert/strict';
import { alertMatrix, alertTotals, compareCells, sortAlertRows, splitItemReason, toTsv, type AlertColumnBase } from '../src/lib/ui/alertTable';

type R = { drawingNo: string; marks: number; state: string };
const cols: AlertColumnBase<R>[] = [
  { key: 'drawingNo', header: 'Drawing No.', sortable: true },
  { key: 'state', header: 'Status', value: (r) => (r.state === 'MISSING' ? 'Not in master' : 'In master – sheet awaited') },
  { key: 'marks', header: 'Marks', sortable: true, total: true, align: 'right' },
  { key: 'action', header: 'Action', noExport: true },
];
const rows: R[] = [
  { drawingNo: 'D-10', marks: 2, state: 'MISSING' },
  { drawingNo: 'D-2', marks: 5, state: 'AWAITING_FILE' },
  { drawingNo: '(no drawing no. on the BOM line)', marks: 1, state: 'MISSING' },
  { drawingNo: 'D-1', marks: 5, state: 'MISSING' },
];

test('alert table: numeric-aware sort, blanks last, stable', () => {
  assert.ok(compareCells('D-2', 'D-10') < 0);
  assert.ok(compareCells('', 'A') > 0);
  assert.ok(compareCells(3, 10) < 0);
  assert.deepEqual(sortAlertRows(rows, cols[0], 'asc').map((r) => r.drawingNo), ['(no drawing no. on the BOM line)', 'D-1', 'D-2', 'D-10']);
  assert.deepEqual(sortAlertRows(rows, cols[0], 'desc').map((r) => r.drawingNo), ['D-10', 'D-2', 'D-1', '(no drawing no. on the BOM line)']);
  // marks desc: ties keep the original order (D-2 before D-1)
  assert.deepEqual(sortAlertRows(rows, cols[2], 'desc').map((r) => r.drawingNo), ['D-2', 'D-1', 'D-10', '(no drawing no. on the BOM line)']);
  assert.deepEqual(sortAlertRows([{ a: null }, { a: 2 }, { a: 1 }], { key: 'a', header: 'A' }, 'desc').map((r) => r.a), [2, 1, null]);
  assert.equal(sortAlertRows(rows, undefined, 'asc').length, 4);
});

test('alert table: totals, matrix with serial + total row, TSV', () => {
  assert.deepEqual(alertTotals(cols, rows), { marks: 13 });
  assert.equal(alertTotals([{ key: 'x', header: 'X' }], rows), null);
  const m = alertMatrix(cols, rows.slice(0, 2), { serial: true });
  assert.deepEqual(m, [
    ['#', 'Drawing No.', 'Status', 'Marks'],
    [1, 'D-10', 'Not in master', 2],
    [2, 'D-2', 'In master – sheet awaited', 5],
    ['', 'Total', '', 7],
  ]);
  assert.equal(toTsv(m), '#\tDrawing No.\tStatus\tMarks\n1\tD-10\tNot in master\t2\n2\tD-2\tIn master – sheet awaited\t5\n\tTotal\t\t7');
  assert.equal(toTsv([['a\tb', 'c\nd']]), 'a b\tc d');
  // no totals -> no total row
  assert.equal(alertMatrix([{ key: 'drawingNo', header: 'D' }], rows).length, 5);
});

test('alert table: hold item split at the first ": "', () => {
  assert.deepEqual(splitItemReason('4P-5 (SC-1): view differs: 2 holes'), { item: '4P-5 (SC-1)', reason: 'view differs: 2 holes' });
  assert.deepEqual(splitItemReason('SC-1'), { item: 'SC-1', reason: '' });
});
