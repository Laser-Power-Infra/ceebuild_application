import { test } from 'node:test';
import assert from 'node:assert/strict';
import { barOwner, markMatch, nestOnBars, ownedBars, pickShare, pickRows, shareMixed, shareSeparate, serveSurplus, splitHeld, surplusBars, type HeldRow } from '../src/lib/rm/surplusTransfer';
import type { OpenLine } from '../src/lib/planning/dailyPlan';

const S = { kerfMm: 3, endAllowanceMm: 10 };
const line = (orderId: number, markNo: string, lengthMm: number, open: number): OpenLine => ({
  key: `${orderId}|${markNo}|${lengthMm}`, orderId, poNumber: `PO-${orderId}`, markNo, lengthMm, open, reservedRank: 2, priority: null, deliveryDue: null, planDate: null, partCode: null,
});

test('held bars split by source with their store rows', () => {
  const rows: HeldRow[] = [
    { id: 5, lengthMm: 6000, qty: 100, source: 'Kept for IND-2-4' },
    { id: 6, lengthMm: 6000, qty: 54, source: 'Kept for IND-2-4' },
    { id: 9, lengthMm: 6000, qty: 17, source: 'Assigned – approval #14' },
    { id: 10, lengthMm: 6000, qty: 0, source: 'Assigned – approval #14' },
  ];
  assert.deepEqual(splitHeld(rows), [
    { source: 'Kept for IND-2-4', bars: 154, rows: [5, 6] },
    { source: 'Assigned – approval #14', bars: 17, rows: [9] },
  ]);
});

test('marks match loosely (case, spaces, hyphens; drawing/mark), never a longer number', () => {
  assert.equal(markMatch('FH 1', 'FH-1'), true);
  assert.equal(markMatch('fh1', 'FH-1'), true);
  assert.equal(markMatch('CB/KESCO/FLP-2', 'FLP-2'), true);
  assert.equal(markMatch('FH-10', 'FH-1'), false);
  assert.equal(markMatch('A1-KIT2', 'A1-KIT'), false);
});

test('assembly prefix "<digits>-" (KESCo 1-FH-1, 3-FH-1) matches; FCH / longer numbers never', () => {
  for (const m of ['1-FH-1', '3-FH-1', '1 - FH-1']) assert.equal(markMatch(m, 'FH-1'), true, m);
  assert.equal(markMatch('3-FTB-1', 'FTB-1'), true);
  assert.equal(markMatch('1-FH-10', 'FH-1'), false);
  assert.equal(markMatch('1-FCH-1', 'FH-1'), false);
  assert.equal(markMatch('1-A1-KIT2', 'A1-KIT'), false);
  assert.equal(markMatch('FH-1', '1-FH-1'), false);
  const marks = ['1-FH-1', '1-FLP-1', '1-FLP-2', '1-FTB-1', '3-FH-1', '3-FLP-1', '3-FLP-2', '3-FTB-1', '1-FCH-1', '3-FCH-2'];
  assert.deepEqual(marks.filter((s) => ['FH-1', 'FLP-1', 'FLP-2', 'FTB-1'].some((w) => markMatch(s, w))), marks.slice(0, 8));
});

test('mixed sharing: small pieces of another order fill the left-over of long cuts; owner = most steel', () => {
  // KESCo FTB-1 1000 × 10 (5 per bar, left-over 5990 − 5012 = 978), Badarpur A1-KIT 50 × 17.
  const k = { ...line(26, 'FTB-1', 1000, 10), priority: 2 };
  const b = { ...line(30, 'A1-KIT', 50, 17), priority: 2 };
  const mixed = shareMixed([{ lengthMm: 6000, bars: 5 }], [k, b], S);
  assert.equal(mixed.unplaced.length, 0);
  assert.equal(mixed.barsUsed, 2);
  assert.ok(mixed.bars.every((x) => x.ownerOrderId === 26));
  assert.ok(mixed.bars.some((x) => x.cuts.some((c) => c.orderId === 30)), 'A1-KIT on a KESCo bar (shared)');
  const sep = shareSeparate(ownedBars(mixed), [k, b], S);
  assert.equal(sep.unplaced.reduce((a, u) => a + u.pcs, 0), 17, 'own bars only: Badarpur has no bar');
  assert.equal(pickShare(mixed, sep), 'MIXED');
});

test('bar owner: most mm, tie -> higher priority', () => {
  const rank = new Map([[1, 0], [2, 1]]);
  assert.equal(barOwner([{ orderId: 1, lengthMm: 100 }, { orderId: 2, lengthMm: 300 }], rank), 2);
  assert.equal(barOwner([{ orderId: 2, lengthMm: 200 }, { orderId: 1, lengthMm: 200 }], rank), 1);
});

test('surplus never negative', () => {
  assert.equal(surplusBars(171, 120), 51);
  assert.equal(surplusBars(171, 171), 0);
  assert.equal(surplusBars(10, 25), 0);
});

test('nesting: 50 mm pieces, 6000 bar, kerf 3, end trim 10 -> 113 per bar', () => {
  // 112 × 50 + 111 × 3 = 5933 <= 5990; 113 × 50 + 112 × 3 = 5986 <= 5990 -> 113 per bar.
  const r = nestOnBars([{ lengthMm: 6000, bars: 10 }], [line(1, 'R04', 50, 226)], S);
  assert.equal(r.barsUsed, 2);
  assert.equal(r.unplaced.length, 0);
  assert.equal(r.placed.get('1|R04|50'), 226);
});

test('holder served first; surplus to the next orders one after the other; never the holder\'s bars', () => {
  const held = [{ lengthMm: 6000, bars: 10 }];
  // Holder needs 3 bars (2 × 2900 per bar -> 6 pcs = 3 bars).
  const res = serveSurplus(
    held,
    [line(2, 'A', 2900, 6)],
    [
      { key: 'K', label: 'KESCo', lines: [line(26, 'FH-1', 1450, 16)] }, // 4 per bar -> 4 bars
      { key: 'B', label: 'Badarpur', lines: [line(30, 'L3', 150, 8), line(30, 'A1-KIT', 50, 17)] }, // 1 bar
    ],
    S,
  );
  assert.equal(res.shortForHolder, false);
  assert.equal(res.holder.barsUsed, 3);
  assert.equal(res.surplusBars, 7);
  assert.equal(res.takers[0].nest.barsUsed, 4);
  assert.equal(res.takers[1].nest.barsUsed, 1);
  assert.deepEqual(res.takers[1].left, [{ lengthMm: 6000, bars: 2 }]);
});

test('holder short -> no surplus, nothing offered', () => {
  const res = serveSurplus([{ lengthMm: 6000, bars: 2 }], [line(2, 'A', 2900, 6)], [{ key: 'K', label: 'KESCo', lines: [line(26, 'FH-1', 1450, 4)] }], S);
  assert.equal(res.shortForHolder, true);
  assert.equal(res.surplusBars, 0);
  assert.equal(res.takers[0].nest.barsUsed, 0);
  assert.equal(res.takers[0].nest.unplaced[0].pcs, 4);
});

test('rows: one row when it holds all the bars, else in the order given', () => {
  const rows: HeldRow[] = [
    { id: 1, lengthMm: 6000, qty: 10, source: 'Kept' },
    { id: 2, lengthMm: 6000, qty: 30, source: 'Kept' },
    { id: 3, lengthMm: 6000, qty: 17, source: 'Approval' },
  ];
  assert.deepEqual(pickRows(rows, [{ key: 'K', lengthMm: 6000, bars: 17 }, { key: 'B', lengthMm: 6000, bars: 2 }]), [
    { key: 'K', rowId: 2, lengthMm: 6000, bars: 17, source: 'Kept' },
    { key: 'B', rowId: 1, lengthMm: 6000, bars: 2, source: 'Kept' },
  ]);
  assert.deepEqual(pickRows(rows, [{ key: 'K', lengthMm: 6000, bars: 45 }]), [
    { key: 'K', rowId: 1, lengthMm: 6000, bars: 10, source: 'Kept' },
    { key: 'K', rowId: 2, lengthMm: 6000, bars: 30, source: 'Kept' },
    { key: 'K', rowId: 3, lengthMm: 6000, bars: 5, source: 'Approval' },
  ]);
});
