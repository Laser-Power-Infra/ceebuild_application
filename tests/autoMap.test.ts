import { test } from 'node:test';
import assert from 'node:assert/strict';
import { autoSplit, barsConsumed, manualSplit, piecesKg, type MapCandidate } from '../src/lib/planning/autoMap';

const c = (over: Partial<MapCandidate>): MapCandidate => ({
  jobLineId: 1,
  jobId: 1,
  jobNo: 'J-1-1',
  orderId: 1,
  poNumber: 'PO-A',
  client: null,
  projectRef: null,
  state: null,
  markNo: 'M1',
  memberName: null,
  drawingNo: null,
  drawingRev: null,
  sectionKey: 'FLAT75X6',
  lengthMm: 1450,
  pending: 10,
  cardStartedAt: null,
  cardNo: null,
  deliveryDue: null,
  holdReason: null,
  ...over,
});

test('plan priority: started job card first, then delivery date', () => {
  const cands = [
    c({ jobLineId: 1, jobId: 1, poNumber: 'LATE', deliveryDue: '2026-12-20', pending: 5 }),
    c({ jobLineId: 2, jobId: 2, poNumber: 'EARLY', deliveryDue: '2026-12-05', pending: 5 }),
    c({ jobLineId: 3, jobId: 3, poNumber: 'ON CARD', deliveryDue: '2027-01-30', pending: 4, cardStartedAt: 1000, cardNo: 'JC-1' }),
  ];
  const r = autoSplit(cands, 12);
  assert.deepEqual(r.split.map((s) => [s.poNumber, s.pieces]), [['ON CARD', 4], ['EARLY', 5], ['LATE', 3]]);
  assert.equal(r.excess, 0);
});

test('excess beyond the balance is not allocated', () => {
  const r = autoSplit([c({ pending: 3 }), c({ jobLineId: 2, pending: 2, holdReason: 'Drawing detail missing' })], 7);
  assert.equal(r.allocated, 3);
  assert.equal(r.excess, 4);
  assert.equal(r.split.find((s) => s.jobLineId === 2)!.pieces, 0);
});

test('manual split: limits, held lines, edited flag', () => {
  const cands = [c({ jobLineId: 1, pending: 5, deliveryDue: '2026-12-01' }), c({ jobLineId: 2, pending: 5, deliveryDue: '2026-12-09' })];
  const same = manualSplit(cands, 6, [{ jobLineId: 1, pieces: 5 }, { jobLineId: 2, pieces: 1 }]);
  assert.equal(same.edited, false);
  const moved = manualSplit(cands, 6, [{ jobLineId: 1, pieces: 1 }, { jobLineId: 2, pieces: 5 }]);
  assert.equal(moved.edited, true);
  assert.equal(moved.excess, 0);
  const partly = manualSplit(cands, 6, [{ jobLineId: 2, pieces: 4 }]);
  assert.equal(partly.excess, 2);
  assert.throws(() => manualSplit(cands, 6, [{ jobLineId: 1, pieces: 6 }]), /only 5/);
  assert.throws(() => manualSplit(cands, 3, [{ jobLineId: 1, pieces: 2 }, { jobLineId: 2, pieces: 2 }]), /more than the pieces/);
  assert.throws(() => manualSplit(cands, 3, [{ jobLineId: 99, pieces: 1 }]), /not a planned line/);
  assert.throws(() => manualSplit([c({ holdReason: 'x' })], 3, [{ jobLineId: 1, pieces: 1 }]), /on hold/);
});

test('bars consumed and weight', () => {
  assert.equal(barsConsumed(9, 4, 10), 3);
  assert.equal(barsConsumed(400, 4, 10), 10);
  assert.equal(piecesKg(10, 1450, 3.5325), 51.221);
  assert.equal(piecesKg(10, 1450, null), null);
});
