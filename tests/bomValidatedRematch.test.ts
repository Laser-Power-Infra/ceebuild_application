import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bomTaskDecision, rejectedForDraftBom, rematchDecision, saysBomNotValidated, type AssignRequestFact } from '../src/lib/satya/bomValidatedRematch';

const rq = (p: Partial<AssignRequestFact> = {}): AssignRequestFact => ({ id: 15, status: 'REJECTED', remark: 'BOM not validated', result: null, decidedAt: '2026-12-09T06:00:00Z', ...p });

test('reason text: BOM not validated in its usual spellings, other reasons not', () => {
  assert.equal(saysBomNotValidated('BOM not validated'), true);
  assert.equal(saysBomNotValidated('Rejected – bom is not yet validated, ask Satya'), true);
  assert.equal(saysBomNotValidated('BOM not validated (draft)'), true);
  assert.equal(saysBomNotValidated('wastage too high'), false);
  assert.equal(saysBomNotValidated('drawing not validated'), false);
  assert.equal(saysBomNotValidated(null), false);
});

test('only rejected requests count; the rule result counts as well as the remark', () => {
  const r = rejectedForDraftBom([rq({ id: 1 }), rq({ id: 2, status: 'PENDING' }), rq({ id: 3, remark: 'no', result: 'Puja: BOM not validated (draft)' }), rq({ id: 4, remark: 'wastage' })]);
  assert.deepEqual(r.map((x) => x.id), [1, 3]);
});

test('task for Satya: live order, draft / no BOM, rejection for the draft BOM, no open task', () => {
  assert.equal(bomTaskDecision({ live: true, bomStatus: 'DRAFT', requests: [rq()], openTask: false }).ok, true);
  assert.equal(bomTaskDecision({ live: true, bomStatus: null, requests: [rq()], openTask: false }).ok, true);
  assert.equal(bomTaskDecision({ live: true, bomStatus: 'DRAFT', requests: [rq()], openTask: true }).ok, false);
  assert.equal(bomTaskDecision({ live: false, bomStatus: 'DRAFT', requests: [rq()], openTask: false }).ok, false);
  assert.equal(bomTaskDecision({ live: true, bomStatus: 'CORRECT', requests: [rq()], openTask: false }).ok, false);
  const other = bomTaskDecision({ live: true, bomStatus: 'DRAFT', requests: [rq({ remark: 'wastage above 5 %' })], openTask: false });
  assert.equal(other.ok, false);
  assert.deepEqual(other.requestIds, []);
});

test('re-match after validation: qualifying orders only, once per validation', () => {
  const reqs = [rq({ id: 15 }), rq({ id: 24, decidedAt: '2026-12-09T07:00:00Z' })];
  const d = rematchDecision({ live: true, bomStatus: 'CORRECT', requests: reqs, lastRunAt: null });
  assert.equal(d.ok, true);
  assert.deepEqual(d.requestIds, [15, 24]);
  // Already re-run after the rejections: not again.
  assert.equal(rematchDecision({ live: true, bomStatus: 'CORRECT', requests: reqs, lastRunAt: '2026-12-09T08:00:00Z' }).ok, false);
  // A new rejection after the last re-run (BOM reopened, rejected again, validated again): runs again for it only.
  const again = rematchDecision({ live: true, bomStatus: 'CORRECT', requests: [...reqs, rq({ id: 40, decidedAt: '2026-12-10T05:00:00Z' })], lastRunAt: '2026-12-09T08:00:00Z' });
  assert.deepEqual(again.requestIds, [40]);
  // BOM still draft, order closed, or no such rejection: nothing.
  assert.equal(rematchDecision({ live: true, bomStatus: 'DRAFT', requests: reqs, lastRunAt: null }).ok, false);
  assert.equal(rematchDecision({ live: false, bomStatus: 'CORRECT', requests: reqs, lastRunAt: null }).ok, false);
  assert.equal(rematchDecision({ live: true, bomStatus: 'CORRECT', requests: [rq({ remark: 'wastage' }), rq({ id: 9, status: 'APPROVED' })], lastRunAt: null }).ok, false);
});
