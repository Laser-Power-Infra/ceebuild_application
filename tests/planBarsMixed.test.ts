import { test } from 'node:test';
import assert from 'node:assert/strict';
import { barPatternLines, planBars, setRoundSequence, type OpenLine } from '../src/lib/planning/dailyPlan';

// Cutting optimizer (Puja 06-12-2026, point 7): mixed patterns over orders, kerf per cut, BOM set ratio, order tags.

const L = (o: Partial<OpenLine>): OpenLine => ({ key: 'k', orderId: 1, poNumber: 'PO1', markNo: 'M1', lengthMm: 1000, open: 10, reservedRank: 2, priority: null, deliveryDue: null, planDate: null, partCode: null, ...o });
const K3 = { kerfMm: 3, endAllowanceMm: 0 };

const ismc = () => [
  L({ key: 'a1', orderId: 1, poNumber: 'PO-A', markNo: 'SC-1', lengthMm: 1476, open: 6, qtyPerSet: 3, deliveryDue: '2027-01-01' }),
  L({ key: 'a9', orderId: 1, poNumber: 'PO-A', markNo: 'SC-9', lengthMm: 75, open: 8, qtyPerSet: 4, deliveryDue: '2027-01-01' }),
  L({ key: 'b12', orderId: 2, poNumber: 'PO-B', markNo: 'CL-12', lengthMm: 385, open: 9, qtyPerSet: 3, deliveryDue: '2027-02-01' }),
];

test('5940 ISMC 75x40: one bar = 3 x 1476 + 3 x 385 + 4 x 75 of two orders, 3 mm kerf per cut', () => {
  const r = planBars(5940, 1, ismc(), K3);
  assert.equal(r.barsUsed, 1);
  const p = r.patterns[0];
  assert.deepEqual(p.cuts, [1476, 1476, 1476, 385, 385, 385, 75, 75, 75, 75]);
  // 4428 + 1155 + 300 = 5883 + 9 kerfs x 3 = 5910; scrap 30 mm.
  assert.equal(p.scrapMm, 30);
  assert.deepEqual(
    p.tags!.map((t) => `${t.poNumber} ${t.markNo}`),
    ['PO-A SC-1', 'PO-A SC-1', 'PO-A SC-1', 'PO-B CL-12', 'PO-B CL-12', 'PO-B CL-12', 'PO-A SC-9', 'PO-A SC-9', 'PO-A SC-9', 'PO-A SC-9'],
  );
  assert.deepEqual(barPatternLines(r.patterns, 5940), ['Bar 1 (5940): 1476 [PO-A SC-1] ×3 + 385 [PO-B CL-12] ×3 + 75 [PO-A SC-9] ×4']);
  assert.equal(r.alloc.get('a1'), 3);
  assert.equal(r.alloc.get('a9'), 4);
  assert.equal(r.alloc.get('b12'), 3);
});

test('repeated mixed bars are one pattern; alloc comes from the tags', () => {
  const r = planBars(5940, 2, ismc(), K3);
  assert.equal(r.patterns.length, 1);
  assert.equal(r.patterns[0].bars, 2);
  assert.equal(r.alloc.get('a1'), 6);
  assert.equal(r.alloc.get('a9'), 8);
  assert.equal(r.alloc.get('b12'), 6);
  assert.equal(r.pieces, 20);
  assert.deepEqual(barPatternLines(r.patterns, 5940), ['Bars 1–2 (5940): 1476 [PO-A SC-1] ×3 + 385 [PO-B CL-12] ×3 + 75 [PO-A SC-9] ×4']);
});

test('set ratio: an order with 2 x 1000 + 1 x 500 per set is cut in whole sets, not the first mark first', () => {
  const lines = [L({ key: 'x', lengthMm: 1000, open: 20, qtyPerSet: 2 }), L({ key: 'y', lengthMm: 500, open: 10, qtyPerSet: 1 })];
  const seq = setRoundSequence(lines).slice(0, 6).map((p) => p.key);
  assert.deepEqual(seq, ['x', 'x', 'y', 'x', 'x', 'y']);
  const r = planBars(6000, 2, lines, { kerfMm: 0, endAllowanceMm: 0 });
  const x = r.alloc.get('x') ?? 0;
  const y = r.alloc.get('y') ?? 0;
  assert.ok(y > 0, 'the 500 mark is cut too');
  // Within one set of the 2 : 1 ratio.
  assert.ok(Math.abs(x / 2 - y) <= 1, `x=${x} y=${y}`);
  // Without qty per set the first line takes the bars (old behaviour).
  const old = planBars(6000, 2, lines.map((l) => ({ ...l, qtyPerSet: null })), { kerfMm: 0, endAllowanceMm: 0 });
  assert.equal(old.alloc.get('x'), 12);
});

test('priority: the higher priority order fills the bars, a lower one only fills the left-over', () => {
  const lines = [
    L({ key: 'low', orderId: 2, poNumber: 'PO-L', lengthMm: 250, open: 10, deliveryDue: '2027-06-01' }),
    L({ key: 'high', orderId: 1, poNumber: 'PO-H', lengthMm: 1900, open: 6, priority: 1, deliveryDue: '2027-09-01' }),
  ];
  const r = planBars(6000, 2, lines, K3);
  assert.equal(r.alloc.get('high'), 6);
  // 3 x 1900 + 2 kerfs = 5706; + 3 + 250 = 5959 <= 6000; a second 250 does not fit.
  assert.equal(r.alloc.get('low'), 2);
  assert.deepEqual(barPatternLines(r.patterns, 6000), ['Bars 1–2 (6000): 1900 [PO-H M1] ×3 + 250 [PO-L M1]']);
});

test('old plans without tags print "[–]"', () => {
  assert.deepEqual(barPatternLines([{ cuts: [1940, 1940, 1940], bars: 4 }, { cuts: [1100], bars: 1 }], 6000), ['Bars 1–4 (6000): 1940 [–] ×3', 'Bar 5 (6000): 1100 [–]']);
});
