import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkCard, type CheckLine } from '../src/lib/planning/cardCheck';

const line = (o: Partial<CheckLine> = {}): CheckLine => ({ id: 1, orderId: 2, poNumber: 'PO1', markNo: 'A1', cutLengthMm: 2000, plannedPcs: 4, orderDead: null, bom: { lengthMm: 2000, sectionKey: 'ISA50X50X6', totalQty: 10, hold: null }, plannedAllOpenCards: 4, ...o });
const card = (lines: CheckLine[], pattern = [{ bars: 2, cuts: [2000, 2000, 1990] }]) => ({ cardNo: 'PC-1', sectionKey: 'ISA 50x50x6', barLengthMm: 6000, barsUsed: 2, pattern, lines });

test('clean card passes', () => { assert.deepEqual(checkCard(card([line()]), 3, 30).fails, []); });
test('pattern short, over bar, length mismatch, dead order, over-planned all fail', () => {
  assert.match(checkCard(card([line({ plannedPcs: 7 })]), 3, 30).fails.join(), /pattern gives 4/);
  assert.match(checkCard(card([line()], [{ bars: 3, cuts: [2000, 2000, 2000] }]), 3, 30).fails.join(), /> bar 6000/);
  assert.match(checkCard(card([line({ cutLengthMm: 1900 })]), 3, 30).fails.join(), /≠ BOM 2000/);
  assert.match(checkCard(card([line({ orderDead: 'CANCELLED' })]), 3, 30).fails.join(), /CANCELLED/);
  assert.match(checkCard(card([line({ plannedAllOpenCards: 12 })]), 3, 30).fails.join(), /> BOM 10/);
});
test('+ tolerance length is a note, not a fail', () => {
  const r = checkCard(card([line({ cutLengthMm: 2010 })], [{ bars: 2, cuts: [2010, 2010, 1950] }]), 3, 30);
  assert.deepEqual(r.fails, []); assert.match(r.notes.join(), /\+10 mm/);
});
test('approved substitution = note', () => {
  const r = checkCard(card([line({ bom: { lengthMm: 2000, sectionKey: 'FLAT90X10', totalQty: 10, hold: null, substitutionOk: true } })]), 3, 30);
  assert.deepEqual(r.fails, []); assert.match(r.notes.join(), /approved substitution/);
});
