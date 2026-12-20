import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rowCheck, sectionSize, sectionType, toCsv } from '../src/lib/factory/cutRegister';

test('section type from key first, then text', () => {
  assert.equal(sectionType('ISMC75X40', 'FT 75X40'), 'Channel');
  assert.equal(sectionType(null, 'ISA 50x50x6'), 'Angle');
  assert.equal(sectionType('FLAT50X8', null), 'Flat / plate');
  assert.equal(sectionType(null, 'Round bar 16 dia'), 'Round bar');
  assert.equal(sectionType(null, 'SQBAR12'), 'Square bar');
  assert.equal(sectionType(null, 'PIPE50NB'), 'Pipe');
});

test('section size', () => {
  assert.equal(sectionSize('ISMC100X50', 'ISMC 100x50'), '100x50');
  assert.equal(sectionSize('L75X75X6', null), '75x75x6');
});

test('row check', () => {
  assert.equal(rowCheck({ orderQty: 6, cutEntries: 6, booked: 6 }), '');
  assert.match(rowCheck({ orderQty: 3, cutEntries: 24, booked: 1 }), /More than order qty \(\+21\)/);
  assert.match(rowCheck({ orderQty: 33, cutEntries: 13, booked: 33 }), /20 booked without cutting entry/);
});

test('csv escapes', () => {
  const csv = toCsv([{ orderId: 1, worksOrder: 'WO-1', poNumber: 'AKS/1, 2', client: 'X', mark: 'M', sectionType: 'Angle', section: 'ISA 50', size: '50', lengthMm: 10, orderQty: 1, cutEntries: 0, booked: 0, balance: 1, unitWtKg: 1, orderKg: 1, cutKg: 0, dispatchedPcs: 0, dispatchedKg: 0, firstDispatch: null, cards: [], lastDate: null, check: '' }]);
  assert.match(csv, /"AKS\/1, 2"/);
});

test('totals and weekly average', async () => {
  const { totalsOf } = await import('../src/lib/factory/cutRegister');
  const base = { orderId: 1, worksOrder: 'WO-1', poNumber: 'P', client: 'C', mark: 'M', sectionType: 'Angle' as const, section: 'ISA 50', size: '50', lengthMm: 100, cards: [], lastDate: null, check: '', unitWtKg: 2 };
  const t = totalsOf(
    [
      { ...base, orderQty: 10, orderKg: 20, cutEntries: 4, booked: 4, cutKg: 8, balance: 6, dispatchedPcs: 4, dispatchedKg: 8, firstDispatch: '2026-12-06' },
      { ...base, orderQty: 5, orderKg: 10, cutEntries: 0, booked: 5, cutKg: 10, balance: 0, dispatchedPcs: 2, dispatchedKg: 4, firstDispatch: null },
    ],
    new Date('2026-12-20T00:00:00Z'),
  );
  assert.equal(t.orderPcs, 15);
  assert.equal(t.orderKg, 30);
  assert.equal(t.cutPcs, 9);
  assert.equal(t.weeks, 2);
  assert.equal(t.avgKgPerWeek, 6);
  assert.equal(t.avgPcsPerWeek, 3);
});
