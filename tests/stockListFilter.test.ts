import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filterStockList, hasStockListFilter, parseStockListQuery, stockListFilterText, stockListOptions } from '../src/lib/factory/stockListFilter';

const rows = [
  { group: 'READY', section: 'Flat 50x6', lengthMm: 1445, poNumber: null, markNo: 'STP-SC-1', partCode: null, note: 'GALV-SrNo-346', hold: null },
  { group: 'UNCUT_ASSIGNED', section: 'Flat 50x6', lengthMm: 6000, poNumber: 'N926Y-00023', markNo: 'FH-1', partCode: null, note: null, hold: null },
  { group: 'CUT_NOT_ASSIGNED', section: 'Angle 75x75x6', lengthMm: 2324, poNumber: null, markNo: '108A3', partCode: null, note: null, hold: 'drawing check – 16 mm short' },
  { group: 'UNCUT_FREE', section: 'Flat 40x5', lengthMm: null, poNumber: null, markNo: null, partCode: null, note: null, hold: null },
];

test('query from the URL: blanks and bad numbers ignored', () => {
  const q = parseStockListQuery({ sec: 'Flat 50x6', lmin: '1000', lmax: 'abc', q: '  ' });
  assert.deepEqual(q, { sec: 'Flat 50x6', lmin: 1000, lmax: null, grp: null, ord: null, q: null, av: false });
  assert.ok(parseStockListQuery({ av: '1' }).av);
  assert.ok(hasStockListFilter(q));
  assert.ok(!hasStockListFilter(parseStockListQuery({})));
});

test('filters: section, length range, group, order / free / hold, words', () => {
  const f = (sp: Record<string, string>) => filterStockList(rows, parseStockListQuery(sp)).map((r) => r.markNo);
  assert.deepEqual(f({ sec: 'Flat 50x6' }), ['STP-SC-1', 'FH-1']);
  assert.deepEqual(f({ lmin: '1000', lmax: '3000' }), ['STP-SC-1', '108A3']);
  assert.deepEqual(f({ grp: 'READY' }), ['STP-SC-1']);
  assert.deepEqual(f({ ord: 'N926Y-00023' }), ['FH-1']);
  assert.deepEqual(f({ ord: 'FREE' }), ['STP-SC-1', null]);
  assert.deepEqual(f({ ord: 'HOLD' }), ['108A3']);
  assert.deepEqual(f({ q: 'galv 346' }), ['STP-SC-1']);
  // "Available only" = no order and not on hold; combines with the others.
  assert.deepEqual(f({ av: '1' }), ['STP-SC-1', null]);
  assert.deepEqual(f({ av: '1', sec: 'Flat 50x6' }), ['STP-SC-1']);
  // A length filter leaves out rows without a length (they cannot be placed in the range).
  assert.deepEqual(f({ lmin: '0' }).includes(null), false);
});

test('options and the filter line', () => {
  const o = stockListOptions(rows);
  assert.deepEqual(o.sections.map((s) => s[0]), ['Angle 75x75x6', 'Flat 40x5', 'Flat 50x6']);
  assert.equal(o.free, 2);
  assert.equal(o.hold, 1);
  assert.equal(o.groups[0][1], 'Uncut free');
  assert.equal(stockListFilterText(parseStockListQuery({ sec: 'Flat 50x6', lmin: '1000', ord: 'FREE', q: 'FH' })), 'Flat 50x6 · 1000–… mm · free · "FH"');
});
