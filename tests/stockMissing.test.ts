import { test } from 'node:test';
import assert from 'node:assert/strict';
import { barsForOrder, offerLengths, planPrefill, planTabOf, proposedVendor, sectionType, smDefaultSort, smFilter, smStatus, smTotals, SM_NO_FILTERS, type SmRow } from '../src/lib/planning/stockMissing';

const cfg = { routeSupplier: 'Aanchal', localPurchaser: 'Avirup', smallLotPurchaser: 'Pandeyji', splitMinKg: 2000 };
const row = (o: Partial<SmRow>): SmRow => ({
  key: `${o.orderId ?? 1}|${o.sectionKey ?? 'ISA50505'}`, sectionKey: 'ISA50505', section: 'ISA 50x50x5', type: 'Angle', orderId: 1, poNumber: 'PO-1', client: 'Laser Power & Infra Limited',
  deliveryDue: '2026-12-20', openPieces: 10, openKg: 100, reason: 'NO_STOCK', tab: 'MISSING', bars: [], indentedLengths: [], status: 'NOT_INDENTED', indentId: null, indentNo: null, indentDate: null,
  orderedTo: null, proposed: { vendor: 'Aanchal', basis: 'quoted', override: false }, expectedDate: null, receivedKg: 0, ...o,
});

test('section type from the key', () => {
  assert.equal(sectionType('ISA50505'), 'Angle');
  assert.equal(sectionType('ISMC100'), 'Channel');
  assert.equal(sectionType('FLAT25X3'), 'Flat');
  assert.equal(sectionType('PLATE6'), 'Plate');
  assert.equal(sectionType('RD16'), 'Round');
  assert.equal(sectionType('SQ12'), 'Square');
  assert.equal(sectionType('PIPE25'), 'Pipe');
});

test('status from indent / PO / receipts', () => {
  assert.equal(smStatus({ indented: false, ordered: false, receivedKg: 0 }), 'NOT_INDENTED');
  assert.equal(smStatus({ indented: true, ordered: false, receivedKg: 0 }), 'NOT_ORDERED');
  assert.equal(smStatus({ indented: true, ordered: true, receivedKg: 0 }), 'ORDERED');
  assert.equal(smStatus({ indented: true, ordered: true, receivedKg: 50 }), 'PARTLY_RECEIVED');
});

test('tab: plan when a bar is available, else missing / awaiting', () => {
  assert.equal(planTabOf({ barsAvailable: 3, status: 'NOT_INDENTED' }), 'PLAN');
  assert.equal(planTabOf({ barsAvailable: 0, status: 'NOT_INDENTED' }), 'MISSING');
  assert.equal(planTabOf({ barsAvailable: 0, status: 'ORDERED' }), 'AWAITING');
});

test('proposed vendor follows the routing rule', () => {
  assert.equal(proposedVendor({ quoted: true, sectionKg: 100, lastVendor: 'X' }, cfg).vendor, 'Aanchal');
  assert.equal(proposedVendor({ quoted: false, sectionKg: 1500, lastVendor: 'X' }, cfg).vendor, 'Pandeyji');
  assert.equal(proposedVendor({ quoted: false, sectionKg: 5000, lastVendor: 'Steel Co' }, cfg).vendor, 'Steel Co');
  assert.equal(proposedVendor({ quoted: false, sectionKg: 5000, lastVendor: null }, cfg).vendor, 'Avirup');
});

test('default sort: status, then due date, then open kg (largest first)', () => {
  const rs = [row({ key: 'a', status: 'ORDERED' }), row({ key: 'b', deliveryDue: '2026-12-30' }), row({ key: 'c', openKg: 500 }), row({ key: 'd', deliveryDue: null })];
  assert.deepEqual([...rs].sort(smDefaultSort).map((r) => r.key), ['c', 'b', 'd', 'a']);
});

test('filters and totals', () => {
  const rs = [row({ key: 'a' }), row({ key: 'b', orderId: 2, poNumber: 'PO-2', status: 'ORDERED', orderedTo: { vendor: 'Aanchal', poNo: 'P1', poDate: null }, proposed: null, openKg: 300 })];
  assert.equal(smFilter(rs, { ...SM_NO_FILTERS, orders: [2] }).length, 1);
  assert.equal(smFilter(rs, { ...SM_NO_FILTERS, q: 'po-1' }).length, 1);
  const t = smTotals(rs);
  assert.equal(t.notIndented, 100);
  assert.equal(t.orderedPending, 300);
  assert.equal(t.byVendor[0].vendor, 'Aanchal');
});

test('bars offered = order\'s indented lengths; prefill covers the open kg', () => {
  const bars = [{ lengthMm: 6000, available: 10, source: 'old stock' }, { lengthMm: 5200, available: 4, source: 'reserved new bar' }, { lengthMm: 4000, available: 0, source: 'offcut' }];
  assert.deepEqual(barsForOrder(bars, [5200]).map((b) => b.lengthMm), [5200]);
  assert.deepEqual(barsForOrder(bars, []).map((b) => b.lengthMm), [6000, 5200]);
  assert.deepEqual(planPrefill({ openKg: 100, openPieces: 10 }, barsForOrder(bars, []), 3.8), { barLengthMm: 6000, bars: 5 });
  assert.equal(planPrefill({ openKg: 100, openPieces: 10 }, [], 3.8), null);
});

import { nestPieces } from '../src/lib/planning/stockMissing';
test('nesting: pieces from the offered bars, cut loss, remnant to offcut, scrap %', () => {
  const r = nestPieces([{ lengthMm: 355, open: 20 }], [{ lengthMm: 6000, available: 1 }], 3, 300);
  assert.equal(r.pcs, 16); // 16 × 355 + 16 cuts × 3 = 5728 → 272 left (< 300 = scrap)
  assert.equal(r.remnantMm, 0);
  assert.equal(r.scrapMm, 6000 - 16 * 355 - 16 * 3);
  assert.match(r.text, /6000 × 1 → 16 pcs of 355, scrap/);
  const big = nestPieces([{ lengthMm: 2000, open: 2 }], [{ lengthMm: 6000, available: 1 }], 3, 300);
  assert.equal(big.pcs, 2);
  assert.equal(big.remnantMm, 6000 - 4000 - 6); // remnant ≥ 300 → offcut, not scrap
  assert.equal(nestPieces([{ lengthMm: 7000, open: 1 }], [{ lengthMm: 6000, available: 3 }], 3, 300).pcs, 0);
});

test('offerLengths: bars received against the order\'s indent are offered in their measured length (ADV-33SETS 6100 on 5500 / 5700 / 5900)', () => {
  const lens = offerLengths([5500, 5700, 5900, 5500], [6100, 6100, null]);
  assert.deepEqual(lens, [6100, 5900, 5700, 5500]);
  const bars = [{ lengthMm: 6100, available: 40, source: 'reserved new bar' }, { lengthMm: 6000, available: 3, source: 'old stock' }];
  assert.deepEqual(barsForOrder(bars, [5500, 5700, 5900]), []); // the old gap: nothing offered
  assert.deepEqual(barsForOrder(bars, lens).map((b) => b.lengthMm), [6100]);
  assert.deepEqual(offerLengths([], []), []);
});
