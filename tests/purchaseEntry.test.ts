import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mapReceivedRows, type OpenPoLine } from '../src/lib/stores/inward';

const L = (lineId: number, indentId: number, barLengthMm: number, orderedBars: number, receivedBars = 0): OpenPoLine => ({ lineId, indentId, indentNo: `IND-${indentId}`, orderId: 1, orderRef: null, sectionKey: 'FLAT_75X6', sectionLabel: 'FL 75x6', barLengthMm, orderedBars, receivedBars, kgPerM: 3.53 });

test('FAC-PUR / MAP-AUTO: 5530 maps to the 5500 line (never 5700), oldest indent first, overflow to the next', () => {
  const lines = [L(10, 2, 5500, 5), L(11, 1, 5500, 15), L(12, 1, 5700, 10)];
  const m = mapReceivedRows('FLAT_75X6', [{ lengthMm: 5530, pcs: 20 }, { lengthMm: 5510, pcs: 2 }], lines, 30);
  assert.deepEqual(m.errors, []);
  assert.equal(m.outOfTol, 0);
  assert.deepEqual(m.rows.map((r) => [r.lineId, r.nos]), [[11, 15], [10, 5], [10, 2]]);
  assert.equal(m.rows[0].wtKg, Math.round(5.53 * 15 * 3.53 * 1000) / 1000);
});

test('FAC-PUR: short / over beyond tolerance is not matched – goes to the nearest line for Puja', () => {
  const lines = [L(10, 1, 5500, 10), L(12, 1, 5700, 10)];
  const m = mapReceivedRows('FLAT_75X6', [{ lengthMm: 5480, pcs: 3 }, { lengthMm: 5560, pcs: 1 }], lines, 30);
  assert.equal(m.outOfTol, 2);
  assert.deepEqual(m.rows.map((r) => r.lineId), [10, 10]);
  assert.deepEqual(mapReceivedRows('ANGLE_50X50X6', [{ lengthMm: 6000, pcs: 1 }], lines, 30).errors.length, 1);
});

test('order sequence: same section + indented length on two orders – the order with the earlier MC is filled first', () => {
  const a = { ...L(20, 5, 5500, 10), orderId: 2 }; // indent raised later but MC of order 2 came first
  const b = { ...L(21, 3, 5500, 10), orderId: 1 };
  const rank = new Map([[2, Date.parse('2026-11-20')], [1, Date.parse('2026-11-25')]]);
  const m = mapReceivedRows('FLAT_75X6', [{ lengthMm: 5520, pcs: 12 }], [a, b], 30, rank);
  assert.deepEqual(m.rows.map((r) => [r.lineId, r.nos]), [[20, 10], [21, 2]]);
});

import { weighCheck } from '../src/lib/stores/inward';
test('incoming weight averaged to kg/m and checked against the standard', () => {
  const w = weighCheck([{ lengthMm: 6000, pcs: 10, actualKg: 228 }, { lengthMm: 5000, pcs: 2, actualKg: 38 }], 3.77, 2);
  assert.equal(w.metres, 70);
  assert.equal(w.avgKgPerM, 3.8);
  assert.equal(w.ok, true);
  assert.equal(weighCheck([{ lengthMm: 6000, pcs: 10, actualKg: 240 }], 3.77, 2).ok, false);
});
