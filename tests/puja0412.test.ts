import { test } from 'node:test';
import assert from 'node:assert/strict';
import { consumableMoq, issueDeadlines, issueLate, moqChangeNeedsApproval, oldStockCharge } from '../src/lib/rules/puja0412';

test('R51: old PO rate higher → current order pays today, extra is scrap cost of the first order', () => {
  // Lot L-003 ANGLE 50x50x6, 74.9 kg, bought at 49.1, today 46.5
  const c = oldStockCharge(74.9, 49.1, 46.5);
  assert.equal(c.chargeRate, 46.5);
  assert.equal(c.chargeRs, 3482.85);
  assert.equal(c.scrapToFirstOrderRs, 194.74);
  assert.equal(c.savingToCurrentRs, 0);
});

test('R51: old PO rate lower → current order pays the old rate, the saving stays with it', () => {
  const c = oldStockCharge(12.1, 50.0, 51.5);
  assert.equal(c.chargeRate, 50.0);
  assert.equal(c.savingToCurrentRs, 18.15);
  assert.equal(c.scrapToFirstOrderRs, 0);
});

const LIM = { p1AssessMin: 30, p1FixMin: 240, p2AssessMin: 60, p3FixDays: 3 };
const SHIFT = { endAt: '2026-12-04T12:30:00Z' };

test('R84: P1 assess 30 min / fix 4 h; P2 assess 60 min / fix by shift end; P3 assess by shift end / fix 3 days', () => {
  assert.deepEqual(issueDeadlines('P1', '2026-12-04T03:30:00Z', SHIFT, LIM), { assessBy: '2026-12-04T04:00:00.000Z', fixBy: '2026-12-04T07:30:00.000Z' });
  assert.deepEqual(issueDeadlines('P2', '2026-12-04T03:30:00Z', SHIFT, LIM), { assessBy: '2026-12-04T04:30:00.000Z', fixBy: '2026-12-04T12:30:00.000Z' });
  assert.deepEqual(issueDeadlines('P3', '2026-12-04T03:30:00Z', SHIFT, LIM), { assessBy: '2026-12-04T12:30:00.000Z', fixBy: '2026-12-07T03:30:00.000Z' });
});

test('R84: late steps', () => {
  const d = issueDeadlines('P1', '2026-12-04T03:30:00Z', SHIFT, LIM);
  assert.equal(issueLate(d, null, null, '2026-12-04T04:10:00Z'), 'ASSESS_LATE');
  assert.equal(issueLate(d, '2026-12-04T03:50:00Z', null, '2026-12-04T08:00:00Z'), 'FIX_LATE');
  assert.equal(issueLate(d, '2026-12-04T03:50:00Z', '2026-12-04T06:00:00Z', '2026-12-04T08:00:00Z'), null);
});

const MOQ = { moqMonths: 1, reorderWeeks: 2, deviationPct: 20 };

test('R82: MOQ from use per 100 MT and the planned load; change over 20 % needs Puja', () => {
  // MIG wire: 2,328 kg over 30 months at 163 MT/month → 47.6 kg per 100 MT; at 160 MT/month MOQ 77, reorder 36
  const m = consumableMoq(2328, 30, 163, 160, MOQ);
  assert.equal(m.usePer100Mt, 47.61);
  assert.equal(m.moq, 77);
  assert.equal(m.reorderLevel, 36);
  assert.equal(moqChangeNeedsApproval(77, 90, MOQ), false);
  assert.equal(moqChangeNeedsApproval(77, 100, MOQ), true);
});
