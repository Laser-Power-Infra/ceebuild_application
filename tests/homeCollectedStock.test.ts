import test from 'node:test';
import assert from 'node:assert/strict';
import { collectionsByMonth, isCustomerReceipt, lastMonths, prevMonth } from '../src/lib/finance/collections';
import { stockFigures, stockHoldReason, isFree } from '../src/lib/factory/stockFigures';
import { rowsOfFilter, stockFilterOf, stockTotals } from '../src/lib/factory/stockFilter';
import { steelGapsFrom } from '../src/lib/finance/gapMarks';

test('fix 11: collected per month = all customer receipts, matched to an order or not; OTHER left out', () => {
  const rows = [
    { date: '2026-12-02', amount: 500000, state: null },
    { date: '2026-12-04', amount: 250000.5, state: 'AUTO' },
    { date: '2026-12-05', amount: 99999, state: 'OTHER' },
    { date: '2026-11-10', amount: 10400000, state: 'ON_ACCOUNT' },
    { date: '2026-10-31', amount: 1, state: 'LINKED' },
  ];
  const m = collectionsByMonth(rows);
  assert.equal(m.get('2026-12'), 750000.5);
  assert.equal(m.get('2026-11'), 10400000);
  assert.equal(isCustomerReceipt({ state: 'other' }), false);
  assert.equal(prevMonth('2026-12'), '2026-11');
  assert.equal(prevMonth('2027-01'), '2026-12');
  assert.deepEqual(lastMonths(m, '2026-12', 3), [
    { month: '2026-10', collected: 1 },
    { month: '2026-11', collected: 10400000 },
    { month: '2026-12', collected: 750000.5 },
  ]);
  assert.equal(lastMonths(new Map(), '2026-12', 2).every((x) => x.collected === 0), true);
});

test('fix 12/13: one stock definition – total = free + assigned + on hold; on hold is never free', () => {
  const rows = [
    { group: 'UNCUT_FREE', kg: 1000, pcs: 2, section: 'ISA 50', hold: null },
    { group: 'UNCUT_FREE', kg: 13339, pcs: 30, section: 'Flat 75x8', hold: stockHoldReason({ notToCut: 'Wrong material – to return' }) },
    { group: 'CUT_NOT_ASSIGNED', kg: 50, pcs: 4, section: 'ISA 50', hold: stockHoldReason({ assignPending: true }) },
    { group: 'CUT_NOT_ASSIGNED', kg: 20, pcs: 1, section: 'Flat 25x3' },
    { group: 'UNCUT_ASSIGNED', kg: 5000, pcs: 0, section: 'All sections' },
    { group: 'READY', kg: 700, pcs: 10, section: 'ISA 50' },
  ];
  const f = stockFigures(rows);
  assert.equal(f.totalKg, 20109);
  assert.equal(f.freeKg, 1020);
  assert.equal(f.holdKg, 13389);
  assert.equal(f.holdRows, 2);
  assert.equal(f.assignedKg, 5700);
  assert.equal(f.totalKg, f.freeKg + f.assignedKg + f.holdKg);
  // Stock page "All stock" chip = the Home tile figure.
  assert.equal(stockTotals(rows).kg, f.totalKg);
  assert.equal(isFree(rows[1]), false);
  assert.match(stockHoldReason({ notToCut: ' Wrong material ' })!, /not to be cut: Wrong material$/);
  assert.equal(stockHoldReason({ notToCut: '  ' }), null);
  // Free filters leave held rows out; the On hold chip lists only them.
  assert.equal(rowsOfFilter(rows, stockFilterOf('un')).length, 1);
  assert.equal(rowsOfFilter(rows, stockFilterOf('of')).length, 1);
  assert.equal(rowsOfFilter(rows, stockFilterOf('hold')).map((r) => r.section).join(','), 'Flat 75x8,ISA 50');
  const chips = ['as', 'un', 'of', 'rd', 'sf', 'hold'].reduce((t, k) => t + stockTotals(rowsOfFilter(rows, stockFilterOf(k))).kg, 0);
  assert.equal(chips, f.totalKg, 'chips add up to All stock');
});

test('fix 14: steel gaps before the opening-stock date are not listed; other checks untouched', () => {
  const items = [
    { check: 'tl_grn', date: '2025-04-20' },
    { check: 'tl_grn', date: '2026-11-24' },
    { check: 'tl_grn', date: null },
    { check: 'bank', date: '2025-04-20' },
    { check: 'steel', date: '2026-11-01' },
  ];
  const steel = (g: { check: string }) => ['tl_grn', 'steel'].includes(g.check);
  const kept = steelGapsFrom(items, '2026-11-24', steel);
  assert.deepEqual(kept.map((g) => `${g.check}:${g.date}`), ['tl_grn:2026-11-24', 'tl_grn:null', 'bank:2025-04-20']);
  assert.equal(steelGapsFrom(items, null, steel).length, 5);
});
