import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boardVa, firstEmail, latestComplianceAlerts, overdueReceivableGroups, profitToDate, qaOfferBlockers, registerFollowUpFlag, registerToAnswer } from '../src/lib/cockpit/integrations';
import { compareRev } from '../src/lib/approvals/register';

test('profit to date: earned from Tally, else the PO-progress estimate', () => {
  assert.deepEqual(profitToDate([{ earnedProfit: 100 }, { earnedProfit: null }, { earnedProfit: -20 }], { net: 999, orders: 3 }), { value: 80, basis: 'earned', orders: 2 });
  assert.deepEqual(profitToDate([{ earnedProfit: null }], { net: 500, orders: 2 }), { value: 500, basis: 'estimate', orders: 2 });
  assert.deepEqual(profitToDate(null, null), { value: null, basis: null, orders: 0 });
});

test('board VA: Tally earned, then projected, then estimate', () => {
  assert.deepEqual(boardVa({ earnedVaPct: 9, projectedVaPct: 11 }, { netPct: 5, incomplete: false }), { value: 9, source: 'Tally' });
  assert.deepEqual(boardVa({ earnedVaPct: null, projectedVaPct: 11 }, undefined), { value: 11, source: 'Tally' });
  assert.deepEqual(boardVa({ earnedVaPct: null, projectedVaPct: null }, { netPct: 5, incomplete: false }), { value: 5, source: 'estimate' });
  assert.deepEqual(boardVa(undefined, { netPct: 5, incomplete: true }), { value: null, source: null });
});

test('overdue receivables grouped per order / party', () => {
  const g = overdueReceivableGroups([
    { party: 'A', orderId: 1, poNumber: 'P1', amount: 100, overdueDays: 10, dueDate: '2026-11-20' },
    { party: 'A', orderId: 1, poNumber: 'P1', amount: 50, overdueDays: 40, dueDate: '2026-10-20' },
    { party: 'B', orderId: null, poNumber: null, amount: 70, overdueDays: 5, dueDate: '2026-11-25' },
    { party: 'C', orderId: 3, poNumber: 'P3', amount: 70, overdueDays: 0, dueDate: '2026-12-25' },
  ]);
  assert.equal(g.length, 2);
  assert.deepEqual(g[0], { key: 'o1', orderId: 1, poNumber: 'P1', party: 'A', amount: 150, bills: 2, maxOverdueDays: 40, oldestDue: '2026-10-20' });
  assert.equal(g[1].key, 'pB');
});

test('QA blockers: order-level and lots holding a ready mark; calibration / consignment left out', () => {
  const r = qaOfferBlockers(
    [
      { lotType: 'RM_LOT', lotLabel: 'Lot 1', code: 'NABL', label: 'NABL TEST TO BE ARRANGED', marks: ['A1'] },
      { lotType: 'RM_LOT', lotLabel: 'Lot 2', code: 'NABL', label: 'NABL TEST TO BE ARRANGED', marks: ['Z9'] },
      { lotType: 'ORDER', lotLabel: 'Bought-outs', code: 'BO', label: 'BOUGHT-OUT INSPECTION TO BE ARRANGED', marks: [] },
      { lotType: 'ORDER', lotLabel: 'Instruments (F-09)', code: 'CALIBRATION', label: 'CALIBRATION', marks: [] },
      { lotType: 'CONSIGNMENT', lotLabel: 'Cons 1', code: 'FINAL', label: 'FINAL', marks: [] },
    ],
    ['a1'],
  );
  assert.equal(r.count, 2);
  assert.deepEqual(r.lots.map((l) => l.lot), ['Lot 1', 'Bought-outs']);
});

test('register: comments to answer only on the latest live revision', () => {
  const e = (id: number, rev: string, status: string, clientComments: string | null = null) => ({ id, orderId: 5, docType: 'AD', docNo: 'AD-4P', rev, status, clientComments });
  assert.deepEqual(registerToAnswer([e(1, 'R0', 'Approved with comments', 'fix item 3'), e(2, 'R1', 'Sent')], compareRev), []);
  assert.deepEqual(registerToAnswer([e(1, 'R0', 'Approved with comments', 'fix item 3')], compareRev).map((x) => x.id), [1]);
  assert.deepEqual(registerToAnswer([e(1, 'R0', 'Approved with comments', ' ')], compareRev), []);
  assert.deepEqual(registerToAnswer([e(1, 'R0', 'Rejected'), e(2, 'R1', 'Superseded')], compareRev).map((x) => x.id), [1]);
});

test('register follow-up flag: > 3 working days (Sunday off), then the follow-up rule', () => {
  // Sent Mon 2026-11-23; Thu 26 = 3 wd -> not flagged; Fri 27 = 4 wd -> flagged.
  assert.equal(registerFollowUpFlag('2026-11-23', null, '2026-11-26', 2), false);
  assert.equal(registerFollowUpFlag('2026-11-23', null, '2026-11-27', 2), true);
  // Followed up on Fri 27: Mon 30 = 2 wd (Sunday off) -> not flagged; Tue 01 = 3 wd -> flagged.
  assert.equal(registerFollowUpFlag('2026-11-23', '2026-11-27', '2026-11-30', 2), false);
  assert.equal(registerFollowUpFlag('2026-11-23', '2026-11-27', '2026-12-01', 2), true);
  assert.equal(registerFollowUpFlag(null, null, '2026-12-01', 2), false);
});

test('compliance: an older document renewed later is not flagged', () => {
  const r = latestComplianceAlerts([
    { partyId: 1, docType: 'PF', validTo: '2026-01-01', status: 'EXPIRED' },
    { partyId: 1, docType: 'PF', validTo: '2027-06-01', status: 'VALID' },
    { partyId: 1, docType: 'ESI', validTo: '2026-12-10', status: 'EXPIRING' },
  ]);
  assert.deepEqual(r.map((d) => d.docType), ['ESI']);
});

test('first e-mail of a to-field', () => {
  assert.equal(firstEmail('Mr X <x@lcc.in>, y@lcc.in'), 'x@lcc.in');
  assert.equal(firstEmail(null), null);
});
