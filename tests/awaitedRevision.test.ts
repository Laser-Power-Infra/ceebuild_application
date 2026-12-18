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

// Fresh POs split into several POs (Puja 18-12-2026, Assam AIIB GI pipe 300 NB, 38 nos on order 30: BA26Y-00022 20 nos,
// BB26Y-00022 6 nos, BD26Y-00031 12 nos): the first is the order's PO no., the others aliases so Tally maps all three.
test('PO nos. in one box: comma / " / " split, a slash inside a PO no. kept, repeats dropped', async () => {
  const { splitPoNos } = await import('../src/lib/orders/awaitedRevision');
  assert.deepEqual(splitPoNos('BA26Y-00022 / BB26Y-00022, BD26Y-00031; ba26y 00022'), ['BA26Y-00022', 'BB26Y-00022', 'BD26Y-00031']);
  assert.deepEqual(splitPoNos('LIL/SBPDCL/RDSS/GI Fabrication Material/2026-27/112'), ['LIL/SBPDCL/RDSS/GI Fabrication Material/2026-27/112']);
  assert.deepEqual(splitPoNos('PO NO-PF25Y-00267'), ['PF25Y-00267']);
  assert.deepEqual(splitPoNos(''), []);
});

test('extra PO nos. become aliases; the order PO no. and repeats are left out', () => {
  const pipe = { description: 'GI pipe 300 NB x 4.5 mm x 5500 mm', qty: 38, unit: 'NOS', rate: 20000, status: 'AWAITED' as const, basis: 'Fresh PO' };
  const p = freshPoPlan('PO AWAITED – ADV-300NB-38', pipe, { poNo: 'BA26Y-00022', poDate: '2026-12-11', extraPoNos: ['BB26Y-00022', 'BD26Y-00031', 'BA26Y 00022', 'PO AWAITED – ADV-300NB-38'] });
  assert.deepEqual(p.extraPos.map((e) => e.key), ['BB26Y00022', 'BD26Y00031']);
  assert.equal(p.value, 760000);
  assert.match(p.poLine.description, /fresh POs BA26Y-00022 \/ BB26Y-00022 \/ BD26Y-00031 dt 11-12-2026/);
});
