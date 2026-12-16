import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lineFor, pickReceiptOrder, type PickLine } from '../src/lib/rm/receiptOrderPick';

const L = (lineId: number, orderId: number, sectionKey: string, lengthMm: number, balance: number): PickLine => ({ lineId, indentId: orderId * 10, orderId, sectionKey, lengthMm, balance });
const A = 'ISA50X50X6';
const F = 'FLAT50X8';
const LINES = [L(1, 2, A, 5830, 65), L(2, 2, A, 5220, 145), L(3, 2, A, 4700, 126), L(4, 2, A, 4600, 163), L(5, 2, A, 4480, 98), L(6, 17, A, 7200, 8), L(7, 2, F, 5350, 68), L(8, 2, F, 5510, 59), L(9, 2, F, 5560, 206), L(10, 2, F, 5720, 76)];

test('bars of 15-12-2026: Angle 50x50x6 goes to the order whose lines have these lengths, not WO-17', () => {
  const r = pickReceiptOrder([{ sectionKey: A, lengthMm: 4720, pcs: 103 }, { sectionKey: A, lengthMm: 4620, pcs: 41 }, { sectionKey: A, lengthMm: 4500, pcs: 92 }], LINES, 20);
  assert.equal(r?.orderId, 2);
  assert.equal(r?.bars, 236);
  assert.deepEqual(r?.lines.map((l) => l?.lengthMm), [4700, 4600, 4480]);
});

test('Flat 50x8: lengths as ordered or +20 mm; only open bars count', () => {
  const r = pickReceiptOrder([{ sectionKey: F, lengthMm: 5370, pcs: 62 }, { sectionKey: F, lengthMm: 5510, pcs: 63 }, { sectionKey: F, lengthMm: 5560, pcs: 179 }, { sectionKey: F, lengthMm: 5720, pcs: 6 }], LINES, 20);
  assert.deepEqual(r?.lines.map((l) => l?.lineId), [7, 8, 9, 10]);
  assert.equal(r?.bars, 62 + 59 + 179 + 6);
});

test('shorter than ordered, another section or a closed line never decides the order', () => {
  assert.equal(lineFor({ sectionKey: A, lengthMm: 4470, pcs: 1 }, LINES, 20), null);
  assert.equal(pickReceiptOrder([{ sectionKey: A, lengthMm: 6100, pcs: 5 }], LINES, 20), null);
  assert.equal(pickReceiptOrder([{ sectionKey: A, lengthMm: 4720, pcs: 5 }], [L(3, 2, A, 4700, 0)], 20), null);
});
