import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isBankInterestKind, notionalAfterActual, splitBankCharges } from '../src/lib/finance/profit';
import { agedForDecision, stockAgeDays } from '../src/lib/satya/stock';
import { parseSatyaSettings, validateSetting } from '../src/lib/satya/settings';
import { payloadProblem, requestSummary } from '../src/lib/approvalRequests';
import { assertNotKeyway } from '../src/lib/outsideJob/rules';

// WP3 – bank / BG / LC charges + actual interest in order profit.
test('splitBankCharges: interest kinds vs charges, totals', () => {
  const rows = [
    { id: 1, date: '2026-11-01', kind: 'BG_COMMISSION', amount: 1200, narration: null, instrument: 'PBG 12' },
    { id: 2, date: '2026-11-05', kind: 'LC_CHARGES', amount: 800.5, narration: 'amend', instrument: null },
    { id: 3, date: '2026-11-30', kind: 'INTEREST', amount: 3000, narration: null, instrument: null },
    { id: 4, date: '2026-11-30', kind: 'BOE_DISCOUNT', amount: 450.25, narration: null, instrument: null },
  ];
  const s = splitBankCharges(rows);
  assert.deepEqual(s.charges.map((r) => r.id), [1, 2]);
  assert.deepEqual(s.interest.map((r) => r.id), [3, 4]);
  assert.equal(s.chargesTotal, 2000.5);
  assert.equal(s.interestTotal, 3450.25);
  assert.equal(isBankInterestKind('discount_interest'), true);
  assert.equal(isBankInterestKind('PROCESSING'), false);
  assert.deepEqual(splitBankCharges([]), { charges: [], interest: [], chargesTotal: 0, interestTotal: 0 });
});

test('notionalAfterActual: actual interest replaces notional, never below 0', () => {
  assert.equal(notionalAfterActual(5000, 0), 5000);
  assert.equal(notionalAfterActual(5000, 1200.4), 3799.6);
  assert.equal(notionalAfterActual(5000, 7000), 0);
  assert.equal(notionalAfterActual(5000, -10), 5000);
});

// WP6 – "Cut – not assigned" ageing + scrap with approval.
test('stockAgeDays / agedForDecision: more than the setting', () => {
  assert.equal(stockAgeDays('2026-11-01T10:00:00Z', '2026-12-02'), 31);
  assert.equal(stockAgeDays('2026-12-05', '2026-12-02'), 0);
  assert.equal(agedForDecision(31, 30), true);
  assert.equal(agedForDecision(30, 30), false);
  assert.equal(agedForDecision(null, 30), false);
});

test('CUT_UNASSIGNED_FLAG_DAYS setting: default 30, stored value wins', () => {
  assert.equal(parseSatyaSettings({}).cutUnassignedFlagDays, 30);
  assert.equal(parseSatyaSettings({ CUT_UNASSIGNED_FLAG_DAYS: '45' }).cutUnassignedFlagDays, 45);
  assert.equal(validateSetting('CUT_UNASSIGNED_FLAG_DAYS', '60'), '60');
  assert.throws(() => validateSetting('CUT_UNASSIGNED_FLAG_DAYS', 'x'));
});

test('STOCK_SCRAP approval request: no order needed, payload checked, summary', () => {
  const p = { source: 'CUT_PIECE', stockId: 7, pcs: 4, kg: 12.5, section: 'ISA 50x50x5', lengthMm: 1200, ageDays: 41 };
  assert.equal(payloadProblem('STOCK_SCRAP', p, null), null);
  assert.equal(payloadProblem('STOCK_SCRAP', { ...p, source: 'X' }, null), 'The stock row is missing.');
  assert.equal(payloadProblem('STOCK_SCRAP', { ...p, pcs: 0 }, null), 'Give the pieces to scrap.');
  assert.match(requestSummary('STOCK_SCRAP', p), /Scrap 4 pcs ISA 50x50x5 · 1200 mm – 12.5 kg, cut piece #7, 41 d unassigned/);
});

test('square bar keyway rule still refuses scrap', () => {
  assert.throws(() => assertNotKeyway('SQ16'), /never scrap/);
  assert.throws(() => assertNotKeyway('X', 'SQUARE'), /never scrap/);
  assert.doesNotThrow(() => assertNotKeyway('ISA505'));
});
