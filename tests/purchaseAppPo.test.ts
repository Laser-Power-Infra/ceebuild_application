import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { appPoNo, dueFollowups, leaksClient, needsRateApproval, pickSupplier, poRefKey, supplierScore } from '../src/lib/purchase/appPo';

const cfg = { ackDays: 1, preDispatchDays: 2, lateCallDays: 2, lateEscalateDays: 5, sendHour: 11 };
const base = { today: '2026-12-25', hourIst: 12, sentOn: '2026-12-23', ackOn: null as string | null, promisedOn: null as string | null, fullyReceived: false, done: new Set<string>() };

describe('purchase PO made in the app (rule 372)', () => {
  it('PO no. by financial year', () => {
    assert.equal(appPoNo(7, '2026-12-25'), 'CB-PO/26-27/0007');
    assert.equal(appPoNo(12, '2027-02-01'), 'CB-PO/26-27/0012');
    assert.equal(poRefKey('cb-po/26-27/0007'), 'CBPO26270007');
  });
  it('follow-up steps', () => {
    assert.deepEqual(dueFollowups({ ...base, hourIst: 9 }, cfg), []);
    assert.deepEqual(dueFollowups(base, cfg), ['ACK_REMIND']);
    assert.deepEqual(dueFollowups({ ...base, ackOn: '2026-12-24', promisedOn: '2026-12-27' }, cfg), ['PRE_DISPATCH']);
    assert.deepEqual(dueFollowups({ ...base, ackOn: '2026-12-24', promisedOn: '2026-12-22', done: new Set(['PRE_DISPATCH']) }, cfg), ['LATE_DAILY', 'CALL_PURCHASE']);
    assert.deepEqual(dueFollowups({ ...base, ackOn: '2026-12-15', promisedOn: '2026-12-19', done: new Set(['PRE_DISPATCH', 'CALL_PURCHASE', 'LATE_DAILY:2026-12-25']) }, cfg), ['ESCALATE']);
    assert.deepEqual(dueFollowups({ ...base, fullyReceived: true }, cfg), []);
  });
  it('supplier pick, score and rate approval', () => {
    assert.equal(supplierScore({ pos: 0, late: 0, lotsReceived: 0, lotsRejected: 0, qtyDevPct: 0 }), 70);
    assert.equal(supplierScore({ pos: 4, late: 1, lotsReceived: 10, lotsRejected: 1, qtyDevPct: 2 }), 84);
    const c = [
      { supplier: 'Aanchal Ispat', rate: 50, on: '2026-12-20', score: 80 },
      { supplier: 'Sanjay Steel', rate: 45, on: '2026-12-20', score: 90 },
      { supplier: 'Other Steel', rate: 50, on: '2026-12-20', score: 90 },
      { supplier: 'Old Quote', rate: 40, on: '2026-10-01', score: 90 },
    ];
    const p = pickSupplier(c, { today: '2026-12-25', maxAgeDays: 30, minScore: 60, blocked: (n) => /sanjay/i.test(n), preferred: 'Aanchal' });
    assert.equal(p?.supplier, 'Aanchal Ispat');
    assert.equal(needsRateApproval(52, 50, 0), true);
    assert.equal(needsRateApproval(50, 50, 0), false);
    assert.equal(needsRateApproval(52, null, 0), false);
  });
  it('client names never on the PO', () => {
    assert.equal(leaksClient('ISA 50x50x5 LANARSY-1', ['Lanarsy Infra']), null);
    assert.equal(leaksClient('ISA 50x50x5 for LANARSY', ['LANARSY']), 'LANARSY');
  });
});
