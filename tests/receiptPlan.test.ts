import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { OpenLine } from '../src/lib/planning/dailyPlan';
import {
  capGroups, defaultWindow, fillOffcuts, groupReceiptBars, lotClass, nextWorkingDay, offcutMm, offcutTag, parseReceiptMarker, receiptMarker, shortBarFits, smallestUsefulOffcut, tagsOf, waLink,
} from '../src/lib/planning/receiptPlan';

const L = (o: Partial<OpenLine>): OpenLine => ({ key: 'k', orderId: 1, poNumber: 'PO1', markNo: 'M1', lengthMm: 1000, open: 10, reservedRank: 2, priority: null, deliveryDue: null, planDate: null, partCode: null, ...o });
const S = { kerfMm: 3, endAllowanceMm: 0 };

test('next working day skips Sunday', () => {
  assert.equal(nextWorkingDay('2026-12-06'), '2026-12-07'); // Sunday -> Monday
  assert.equal(nextWorkingDay('2026-12-05'), '2026-12-07'); // Saturday -> Monday
  assert.equal(nextWorkingDay('2026-12-07'), '2026-12-08');
  assert.deepEqual(defaultWindow('2026-12-06', 2), { from: '2026-12-05', to: '2026-12-06' });
});

test('lot class: OK lots first, decided short / over lots next, undecided never', () => {
  assert.equal(lotClass('ACCEPTED', 'OK'), 'OK');
  assert.equal(lotClass('DEBIT_NOTE', 'SHORT'), 'DECIDED');
  assert.equal(lotClass('ACCEPTED_REPLANNED', 'OVER_TOL'), 'DECIDED');
  assert.equal(lotClass('PENDING', 'OK'), 'WAITING');
  assert.equal(lotClass('VENDOR_HOLD', 'SHORT'), 'WAITING');
  assert.equal(lotClass('REJECTED', 'OK'), 'REJECTED');
});

test('offcut fill: remnant >= piece + kerf only, never a bar without cuts', () => {
  // 6000 bar, 2 x 2500 cut -> 6000 - 5003 = 997 left.
  assert.equal(offcutMm(6000, [2500, 2500], S), 997);
  const r = fillOffcuts([{ cuts: [2500, 2500], bars: 2 }, { cuts: [], bars: 1 }], 6000, [L({ key: 'a', lengthMm: 995, open: 5 }), L({ key: 'b', lengthMm: 990, open: 1, priority: 1 })], S);
  // b (higher priority) first on bar 1, then a (995 + 3 = 998 > 997 does not fit) -> bar 2 gets nothing from a either.
  assert.equal(r.alloc.get('b'), 1);
  assert.equal(r.alloc.get('a'), undefined);
  assert.equal(r.pieces, 1);
  assert.equal(r.patterns.reduce((a, p) => a + p.bars, 0), 2);
  const r2 = fillOffcuts([{ cuts: [2500, 2500], bars: 2 }], 6000, [L({ key: 'c', lengthMm: 400, open: 3 })], S);
  // 997 -> 400 + 3 fits twice per bar (997 -> 594 -> 191), only 3 open.
  assert.equal(r2.alloc.get('c'), 3);
  assert.equal(smallestUsefulOffcut([{ lengthMm: 400, open: 1 }, { lengthMm: 300, open: 0 }], 3), 403);
});

test('short bar suggestion: lengths that fit, least waste first', () => {
  const f = shortBarFits(5800, [L({ key: 'a', markNo: 'A', lengthMm: 6000 }), L({ key: 'b', markNo: 'B', lengthMm: 2897 }), L({ key: 'c', markNo: 'C', lengthMm: 2000 })], S);
  assert.deepEqual(f.map((x) => x.markNo), ['B', 'C']);
  assert.equal(f[0].perBar, 2);
});

test('receipt groups: OK lots first, free + order shares, cap trims free then low priority', () => {
  const g = groupReceiptBars([
    { lotId: 1, sectionKey: 'ISMC75X40', measuredLengthMm: 6000, cls: 'OK', shares: [{ orderId: 10, bars: 20 }, { orderId: null, bars: 5 }] },
    { lotId: 2, sectionKey: 'ISMC75X40', measuredLengthMm: 6000, cls: 'DECIDED', shares: [{ orderId: 11, bars: 4 }] },
    { lotId: 3, sectionKey: 'ISMC75X40', measuredLengthMm: 6000, cls: 'WAITING', shares: [{ orderId: 11, bars: 4 }] },
  ]);
  assert.equal(g.length, 2);
  assert.equal(g[0].cls, 'OK');
  assert.equal(g[0].total, 25);
  const trimmed = capGroups(g, 22, (id) => (id === 10 ? 1 : 3));
  assert.equal(trimmed, 7);
  // Decided lot trimmed first (4), then free (3) of the OK lot.
  assert.equal(g[1].total, 0);
  assert.equal(g[0].byOrder.get(null), 2);
  assert.equal(g[0].byOrder.get(10), 20);
});

test('marker, tags and WhatsApp link', () => {
  const m = receiptMarker({ vendorId: 7, from: '2026-12-04', to: '2026-12-05' });
  assert.deepEqual(parseReceiptMarker(`From received material ${m}`), { vendorId: 7, from: '2026-12-04', to: '2026-12-05' });
  assert.equal(parseReceiptMarker('plain'), null);
  assert.equal(offcutTag('LCC 1', 'SC-1'), 'Offcut use – LCC 1 SC-1 (no indent yet)');
  assert.equal(tagsOf({ tags: new Map([['1', 'x']]) }).get('1'), 'x');
  assert.equal(tagsOf({ tags: { 2: 'y' } }).get('2'), 'y');
  assert.equal(tagsOf({}).size, 0);
  assert.equal(waLink('98300 12345', 'hi'), 'https://wa.me/919830012345?text=hi');
  assert.equal(waLink('', 'hi'), null);
});
