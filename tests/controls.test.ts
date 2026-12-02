import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { canDecide, detectPoSplitting, isAway, monthlyApprovalsReport, requiredTier, routeItem, type AwaySettings, type MatrixRow } from '../src/lib/controls/approvals';
import { evaluateVariance, flagOverdue, leakageSummary, pickCycleCountItems, reasonDue, type Tolerance } from '../src/lib/controls/leakage';
import { checkerProblem, genericApplicable, isBackdated, makerCheckerProblem } from '../src/lib/controls/audit';
import { piTransition, reminderDue } from '../src/lib/controls/pendingInputs';
import { followUpCategory } from '../src/lib/cockpit/followupCategory';

const row = (p: Partial<MatrixRow>): MatrixRow => ({
  id: 1,
  approvalType: 'PO',
  label: 'PO',
  valueLimit: null,
  approverName: 'Puja Agarwal',
  approverUserId: null,
  approverPhone: null,
  backupName: 'Deepakji',
  backupUserId: null,
  backupPhone: '9800000000',
  escalationHours: 24,
  pendingInput: null,
  active: true,
  ...p,
});
const away: AwaySettings = { pujaAway: false, awayFrom: null, awayTo: null, awayDelegateName: 'Deepakji', awayDelegateUserId: 9, awayDelegatePhone: null };

describe('approval matrix', () => {
  const m = [row({ id: 1, valueLimit: 50000, approverName: 'Purchase exec', approverUserId: 5 }), row({ id: 2, valueLimit: null, approverUserId: 1 })];
  it('picks the lowest tier that covers the value', () => {
    assert.equal(requiredTier(m, 'PO', 20000)?.id, 1);
    assert.equal(requiredTier(m, 'PO', 80000)?.id, 2);
    assert.equal(requiredTier(m, 'PO', null)?.id, 2);
    assert.equal(requiredTier(m, 'XYZ', 1), null);
  });
  it('enforces limits', () => {
    const exec = { id: 5, name: 'Purchase exec', role: 'User' };
    const puja = { id: 1, name: 'Puja Agarwal', role: 'Admin' };
    assert.equal(canDecide(m, 'PO', 20000, exec).ok, true);
    assert.equal(canDecide(m, 'PO', 80000, exec).ok, false);
    assert.equal(canDecide(m, 'PO', 80000, puja).ok, true);
    assert.equal(canDecide(m, 'PO', 20000, puja).ok, true); // higher tier may approve lower values
    assert.equal(canDecide([], 'PO', 1, exec).ok, false);
    assert.equal(canDecide([], 'PO', 1, puja).ok, true);
    // tier without a linked login: Admin decides
    assert.equal(canDecide([row({})], 'PO', 1, { id: 3, name: 'Someone', role: 'Admin' }).ok, true);
  });
  it('routes to the backup after the escalation hours and to the delegate when Puja is away', () => {
    const t = row({});
    assert.equal(routeItem(t, 5, away, '2026-12-02').approver, 'Puja Agarwal');
    const late = routeItem(t, 30, away, '2026-12-02');
    assert.equal(late.approver, 'Deepakji');
    assert.equal(late.escalated, true);
    const a = { ...away, pujaAway: true, awayFrom: '2026-12-01', awayTo: '2026-12-05' };
    assert.equal(isAway(a, '2026-12-06'), false);
    assert.equal(routeItem(t, 1, a, '2026-12-03').why, 'Puja away');
  });
  it('finds PO splitting', () => {
    const g = detectPoSplitting(
      [
        { key: 'a', party: 'Avirup', amount: 40000, date: '2026-11-01' },
        { key: 'b', party: 'avirup', amount: 30000, date: '2026-11-04' },
        { key: 'c', party: 'Avirup', amount: 30000, date: '2026-11-30' },
        { key: 'd', party: 'Other', amount: 45000, date: '2026-11-01' },
      ],
      50000,
      7,
    );
    assert.equal(g.length, 1);
    assert.deepEqual(g[0].keys, ['a', 'b']);
    assert.deepEqual(detectPoSplitting([], null, 7), []);
  });
  it('monthly report', () => {
    const r = monthlyApprovalsReport(
      [
        { approvalType: 'PO', action: 'APPROVED', via: 'WHATSAPP_LINK', byName: 'Puja', createdAt: '2026-11-10T10:00:00Z', requestedAt: '2026-11-10T06:00:00Z' },
        { approvalType: 'PO', action: 'REJECTED', via: 'APP', byName: 'Puja', createdAt: '2026-11-11T10:00:00Z', requestedAt: '2026-11-11T08:00:00Z' },
        { approvalType: 'PO', action: 'ESCALATED', via: 'N8N', byName: null, createdAt: '2026-11-12T10:00:00Z', requestedAt: null },
        { approvalType: 'PO', action: 'APPROVED', via: 'APP', byName: 'Puja', createdAt: '2026-12-01T10:00:00Z', requestedAt: null },
      ],
      '2026-11',
    );
    assert.deepEqual(r[0], { approvalType: 'PO', approved: 1, rejected: 1, escalated: 1, viaLink: 1, avgHours: 3, byApprover: { Puja: 2 } });
  });
});

describe('leakage checks', () => {
  const tol = (p: Partial<Tolerance>): Tolerance => ({ code: 'X', label: 'X', threshold: 2, unit: '%', compare: 'ABS', active: true, ...p });
  it('evaluates against tolerance', () => {
    assert.equal(evaluateVariance(tol({ threshold: 2.5 }), 1030, 1000)?.flagged, true);
    assert.equal(evaluateVariance(tol({ threshold: 2.5 }), 1020, 1000)?.flagged, false);
    assert.equal(evaluateVariance(tol({ compare: 'OVER', threshold: 2 }), 95, 100)?.flagged, false);
    assert.equal(evaluateVariance(tol({ compare: 'UNDER', threshold: 5 }), 94, 100)?.flagged, true);
    assert.equal(evaluateVariance(tol({ unit: 'pp', compare: 'OVER', threshold: 0.5 }), 8.7, 8)?.variance, 0.7);
    assert.equal(evaluateVariance(tol({ threshold: null }), 200, 100)?.flagged, false);
    assert.equal(evaluateVariance(tol({}), NaN, 1), null);
  });
  it('reason due in working days, overdue', () => {
    assert.equal(reasonDue('2026-12-04', 2), '2026-12-07'); // Fri + 2 wd (Sun off) = Mon
    assert.equal(flagOverdue({ status: 'OPEN', reasonDue: '2026-12-01', reason: null }, '2026-12-02'), true);
    assert.equal(flagOverdue({ status: 'EXPLAINED', reasonDue: '2026-12-01', reason: 'x' }, '2026-12-02'), false);
  });
  it('cycle count pick is stable per month', () => {
    const ids = Array.from({ length: 40 }, (_, i) => i + 1);
    const a = pickCycleCountItems(ids, 10, '2026-12');
    assert.equal(a.length, 10);
    assert.deepEqual(a, pickCycleCountItems([...ids].reverse(), 10, '2026-12'));
    assert.equal(new Set(a).size, 10);
  });
  it('summary', () => {
    const s = leakageSummary(
      [
        { checkCode: 'ZINC_VS_NORM', status: 'OPEN', partyName: 'Sinha', createdAt: '2026-11-03T00:00:00Z', reason: null, reasonDue: '2026-11-05' },
        { checkCode: 'ZINC_VS_NORM', status: 'CLOSED', partyName: 'Sinha', createdAt: '2026-11-10T00:00:00Z', reason: 'ok', reasonDue: '2026-11-12' },
      ],
      '2026-11',
      '2026-12-02',
    );
    assert.equal(s.total, 2);
    assert.equal(s.overdue, 1);
    assert.deepEqual(s.repeatParties, [{ party: 'Sinha', count: 2 }]);
  });
});

describe('audit and protection', () => {
  it('back-dated entries', () => {
    assert.equal(isBackdated('2026-11-25', '2026-11-30T05:00:00Z', 2), true);
    assert.equal(isBackdated('2026-11-28', '2026-11-30T05:00:00Z', 2), false);
    assert.equal(isBackdated(null, '2026-11-30T05:00:00Z', 2), false);
  });
  it('maker-checker', () => {
    assert.equal(makerCheckerProblem('VENDOR_GST', 'party_master', 3, { gst_no: { old: 'A', new: 'B' } }, 'GST changed'), null);
    assert.match(String(makerCheckerProblem('VENDOR_GST', 'party_master', 3, { gst_no: { old: 'A', new: 'A' } }, 'GST changed')), /same/);
    assert.match(String(makerCheckerProblem('X', 'party_master', 3, { gst_no: { old: 'A', new: 'B' } }, 'reason')), /Unknown/);
    assert.match(String(makerCheckerProblem('RATE', 'a;drop', 3, { v: { old: '1', new: '2' } }, 'reason')), /Invalid table/);
    assert.match(String(checkerProblem(4, 'Amit', { id: 4, name: 'Amit' })), /cannot approve/);
    assert.equal(checkerProblem(4, 'Amit', { id: 1, name: 'Puja' }), null);
    assert.equal(genericApplicable('party_master', { gst_no: { old: null, new: 'X' } }), true);
    assert.equal(genericApplicable('party_master', { name: { old: null, new: 'X' } }), false);
  });
});

describe('pending inputs', () => {
  it('status transitions', () => {
    assert.deepEqual(piTransition('OPEN', 'ANSWER', false), { status: 'ANSWERED' });
    assert.ok('error' in piTransition('ANSWERED', 'ACCEPT', false));
    assert.deepEqual(piTransition('ANSWERED', 'RETURN', true), { status: 'RETURNED' });
    assert.ok('error' in piTransition('ACCEPTED', 'ANSWER', false));
  });
  it('reminders', () => {
    const p = { status: 'OPEN', ownerName: 'Minmoy', dueDate: '2026-11-30', lastReminderAt: null, createdAt: '2026-11-25T00:00:00Z' };
    assert.equal(reminderDue(p, '2026-12-02', 3), true);
    assert.equal(reminderDue({ ...p, lastReminderAt: '2026-12-01T00:00:00Z' }, '2026-12-02', 3), false);
    assert.equal(reminderDue({ ...p, ownerName: null }, '2026-12-02', 3), false);
    assert.equal(reminderDue({ ...p, dueDate: '2026-12-10' }, '2026-12-02', 3), false);
  });
});

describe('follow-up categories', () => {
  it('maps who types', () => {
    assert.equal(followUpCategory('Client'), 'CLIENT');
    assert.equal(followUpCategory('Supplier'), 'VENDOR');
    assert.equal(followUpCategory('Galvanizer'), 'VENDOR');
    assert.equal(followUpCategory('Job worker'), 'VENDOR');
    assert.equal(followUpCategory('Receivable'), 'RECEIVABLE');
    assert.equal(followUpCategory('Satya'), 'INTERNAL');
    assert.equal(followUpCategory('Transporter', 'fu:12:PAYABLE'), 'PAYABLE');
  });
});
