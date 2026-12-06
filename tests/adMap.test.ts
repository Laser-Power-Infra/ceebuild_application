import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adMarker, adMarkerRow, adStatus, matchAppEntries, planAdRow, targetOf, type AdRow, type S1Ref } from '../src/lib/legacy/adMap';

const row = (p: Partial<AdRow> = {}): AdRow => ({
  lgRowId: 7,
  tab: 'OUT',
  date: '2025-06-10',
  challanNo: 'CB/25-26/17',
  challanKey: 'CB/25-26/17',
  partyId: 3,
  partyRaw: 'Sinha Galvanising',
  description: 'MS ANGLE 50x50x6',
  moveType: 'GI_OUT',
  kg: 1000,
  amount: null,
  mapStatus: 'MAPPED_S1',
  bySection: {},
  ...p,
});
const s1 = (p: Partial<S1Ref> = {}): S1Ref => ({ orderId: 11, lgOrderId: 5, poLabel: 'PO 123', markNo: 'A1', pcs: 10, kg: 1000, partyId: 3, date: '2025-06-10', ...p });
const ctx = (p = {}) => ({ s1: [s1()], oldDispatch: [], sameChallanKg: [], tolPct: 1, dayWindow: 3, partyIsVendor: true, ...p });

test('types map to app entries', () => {
  assert.equal(targetOf('GI_OUT'), 'GALV_OUT');
  assert.equal(targetOf('DISPATCH_BLACK'), 'DISPATCH');
  assert.equal(targetOf('OTHER'), 'NONE');
});

test('clean galvanising-out challan = ready, one order with its marks', () => {
  const p = planAdRow(row(), ctx());
  assert.deepEqual(p.conflicts, []);
  assert.deepEqual(p.missing, []);
  assert.equal(p.orders.length, 1);
  assert.deepEqual(p.orders[0].lines, [{ markNo: 'A1', pcs: 10 }]);
  assert.equal(adStatus(row(), p, [], null), 'READY');
});

test('weight in the AD Report differs from the old movement sheet = conflict for Puja', () => {
  const p = planAdRow(row({ kg: 1100 }), ctx());
  assert.match(p.conflicts[0], /Weight differs/);
  assert.equal(adStatus(row({ kg: 1100 }), p, [], null), 'CONFLICT');
});

test('same challan twice with other weights = conflict', () => {
  const p = planAdRow(row(), ctx({ sameChallanKg: [900] }));
  assert.ok(p.conflicts.some((c) => /2 times/.test(c)));
});

test('old PO not linked to an app order = needs the order', () => {
  const p = planAdRow(row(), ctx({ s1: [s1({ orderId: null })] }));
  assert.ok(p.missing.some((m) => /not linked/.test(m)));
  assert.equal(adStatus(row(), p, [], null), 'NEEDS_INFO');
});

test('dispatch already in the old dispatch register with the same weight = nothing to create', () => {
  const r = row({ moveType: 'DISPATCH_BLACK' });
  const p = planAdRow(r, ctx({ oldDispatch: [{ date: '2025-06-11', kg: 1000, orderId: 11, partyId: null }] }));
  assert.equal(p.inOldRegister, true);
  assert.equal(adStatus(r, p, [], null), 'OLD_REGISTER');
  const q = planAdRow(r, ctx({ oldDispatch: [{ date: '2025-06-11', kg: 800, orderId: 11, partyId: null }] }));
  assert.equal(adStatus(r, q, [], null), 'CONFLICT');
});

test('purchase before the takeover date = history only', () => {
  const r = row({ moveType: 'PURCHASE', tab: 'IN-OUT' });
  assert.equal(adStatus(r, planAdRow(r, ctx({ s1: [] })), [], '2026-04-01'), 'HISTORY');
});

test('app entry with the same challan no. = link', () => {
  const m = matchAppEntries(row(), [{ ref: 'galv_challans:1', label: 'x', target: 'GALV_OUT', date: '2025-06-10', kg: 1000, partyId: 3, challanKey: 'CB/25-26/17', orderId: 11, fromRow: null }], 1, 3);
  assert.equal(m[0].ok, true);
  assert.equal(adMarkerRow(`old ${adMarker(42)}`), 42);
});
