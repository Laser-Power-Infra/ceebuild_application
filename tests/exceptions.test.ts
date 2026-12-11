import { test } from 'node:test';
import assert from 'node:assert/strict';
import { interimIsException, lateEntryProblem, restoreProblem, splitRelease } from '../src/lib/exceptions/rules';
import { payloadProblem, requestSummary } from '../src/lib/approvalRequests';

const today = '2026-12-11';

test('late entry: only older than 60 days, with reason, proof kind and file', () => {
  const ok = { date: '2026-09-01', qty: 10, reason: 'Entry missed during audit', proofKind: 'CHALLAN', proofKey: 'late-entry/x.pdf' };
  assert.equal(lateEntryProblem(ok, today, 60), null);
  assert.match(lateEntryProblem({ ...ok, date: '2026-11-01' }, today, 60)!, /within 60 days/);
  assert.match(lateEntryProblem({ ...ok, date: '2026-12-20' }, today, 60)!, /future/);
  assert.match(lateEntryProblem({ ...ok, proofKey: '' }, today, 60)!, /Attach the proof/);
  assert.match(lateEntryProblem({ ...ok, proofKind: 'PHOTO' }, today, 60)!, /kanta slip, challan or invoice/);
  assert.match(lateEntryProblem({ ...ok, reason: 'x' }, today, 60)!, /reason/);
  assert.match(lateEntryProblem({ ...ok, qty: 1.5 }, today, 60)!, /whole number/);
});

test('interim value: exception when unconfirmed and expired / no valid-till', () => {
  assert.equal(interimIsException({ pendingInput: true, validTill: null }, today), true);
  assert.equal(interimIsException({ pendingInput: true, validTill: '2026-12-10' }, today), true);
  assert.equal(interimIsException({ pendingInput: true, validTill: '2026-12-11' }, today), false);
  assert.equal(interimIsException({ pendingInput: false, validTill: '2026-01-01' }, today), false);
});

test('restore: refused when active, changed since the delete, or re-entered', () => {
  const snap = { qty: 5, sectionKey: 'ISA50X50X6', lengthMm: 6000 };
  const now = { ...snap, active: false };
  assert.equal(restoreProblem(snap, now, []), null);
  assert.match(restoreProblem(snap, { ...now, active: true }, [])!, /already in stock/);
  assert.match(restoreProblem(snap, { ...now, qty: 3 }, [])!, /changed since/);
  assert.match(restoreProblem(snap, now, [{ id: 9, qty: 5 }])!, /Re-entered.*#9/);
  assert.equal(restoreProblem(snap, { ...now, sectionKey: 'isa50x50x6' }, []), null);
});

test('supply release split: released + held, sets and kg follow qty', () => {
  const s = splitRelease({ totalQty: 10, qtyPerSet: 2, sets: 5, totalWtKg: 100 }, 4);
  assert.deepEqual(s.released, { totalQty: 4, qtyPerSet: 2, sets: 2, totalWtKg: 40 });
  assert.deepEqual(s.held, { totalQty: 6, qtyPerSet: 2, sets: 3, totalWtKg: 60 });
  assert.equal(splitRelease({ totalQty: 10, qtyPerSet: null, sets: null, totalWtKg: null }, 10).held, null);
  assert.throws(() => splitRelease({ totalQty: 10, qtyPerSet: 2, sets: 5, totalWtKg: 100 }, 11), /more than/);
  assert.throws(() => splitRelease({ totalQty: 10, qtyPerSet: 2, sets: 5, totalWtKg: 100 }, 0), /above 0/);
});

test('approval types: late entry / supply release / restore payloads', () => {
  assert.equal(payloadProblem('LATE_ENTRY', { cardLineId: 1, operation: 'CROPPING', qty: 4, date: '2026-09-01', proofKey: 'k' }, 7), null);
  assert.match(payloadProblem('LATE_ENTRY', { cardLineId: 1, operation: 'CROPPING', qty: 4, date: '2026-09-01' }, 7)!, /proof/);
  assert.equal(payloadProblem('SUPPLY_RELEASE', { lines: [{ pieceId: 3, qty: 2 }], mailThread: 'abc' }, 7), null);
  assert.match(payloadProblem('SUPPLY_RELEASE', { lines: [{ pieceId: 3, qty: 2 }] }, 7)!, /confirmation/);
  assert.match(payloadProblem('SUPPLY_RELEASE', { lines: [], confirmRef: 'x' }, 7)!, /held lines/);
  assert.match(payloadProblem('SUPPLY_RELEASE', { lines: [{ pieceId: 3, qty: 2 }], confirmRef: 'x' }, null)!, /order/);
  assert.equal(payloadProblem('ENTRY_RESTORE', { deleteId: 2, refId: 5 }, null), null);
  assert.match(requestSummary('SUPPLY_RELEASE', { lines: [{ markNo: 'SC-1', qty: 2, of: 5 }], confirmRef: 'LCC/22' }), /SC-1 2\/5/);
});
