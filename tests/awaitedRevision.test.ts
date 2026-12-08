import { test } from 'node:test';
import assert from 'node:assert/strict';
import { counterOfferText, freshPoPlan, revisionValue } from '../src/lib/orders/awaitedRevision';

// Revision awaited – fresh PO / MC (Puja 08-12-2026): Laser DTR fencing Badarpur balance 33 sets stays on order 9
// (PO OZ26826-003 amended to 133 sets); the fresh PO edits that order, never a new one.
const rev = { description: 'DTR fencing Badarpur balance 33 sets', qty: 33, unit: 'SETS', rate: 25500, status: 'AWAITED' as const, basis: 'Offer CEE-000542' };

test('value of the revision', () => {
  assert.equal(revisionValue(33, 25500), 841500);
});

test('same PO no. (any spelling) = amendment, no alias; revision rate kept when blank', () => {
  const p = freshPoPlan('OZ26826-003', rev, { poNo: 'PO NO-OZ26826 003', poDate: '2026-12-15', mcNo: 'M926Y-120' });
  assert.equal(p.samePo, true);
  assert.equal(p.aliasKey, null);
  assert.equal(p.value, 841500);
  assert.equal(p.rateDiffers, false);
  assert.match(p.poLine.description, /amended PO OZ26826 003 dt 15-12-2026, MC M926Y-120/);
});

test('another PO no. = alias on the order; the PO rate is booked and the difference shown', () => {
  const p = freshPoPlan('OZ26826-003', rev, { poNo: 'OZ26826-009', poDate: '2026-12-15', rate: 24000 });
  assert.equal(p.samePo, false);
  assert.equal(p.aliasKey, 'OZ26826009');
  assert.equal(p.rate, 24000);
  assert.equal(p.rateDiffers, true);
  assert.match(p.summary, /revision rate was Rs 25,500/);
});

test('bad input and closed revisions are refused', () => {
  assert.throws(() => freshPoPlan('OZ26826-003', rev, { poNo: '', poDate: '2026-12-15' }), /fresh PO no/);
  assert.throws(() => freshPoPlan('OZ26826-003', rev, { poNo: 'OZ1', poDate: '15-12-2026' }), /PO date/);
  assert.throws(() => freshPoPlan('OZ26826-003', rev, { poNo: 'OZ26826-009', poDate: '2026-12-15', qty: 0 }), /Qty/);
  assert.throws(() => freshPoPlan('OZ26826-003', { ...rev, status: 'APPLIED' }, { poNo: 'OZ26826-009', poDate: '2026-12-15' }), /already applied/);
});

test('counter-offer line', () => {
  assert.equal(counterOfferText({ date: '2026-12-07', by: 'Dipjoy Saha (Laser)', rate: 22500, basis: 'FORD', decision: 'REJECTED', decidedOn: '2026-12-08', note: 'Rate held at Rs 25,500/set' }), '07-12-2026 Dipjoy Saha (Laser): Rs 22,500 FORD – rejected 08-12-2026 (Rate held at Rs 25,500/set)');
});
