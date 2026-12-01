import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  splitPoRefs,
  isPoNumber,
  poKey,
  orderLabel,
  linkStatus,
  dispatchStatus,
  moveType,
  stdKg,
  openingBalanceDecision,
  jobCardStatus,
  indentRef,
  qtyCell,
  flagCell,
} from '../src/lib/legacy/history';
import { HIST_VIEWS } from '../src/modules/legacy/historyViews';

test('PO split: several PO codes in one cell are split, anything else stays one ref', () => {
  assert.deepEqual(splitPoRefs('BA26Y-00001\nBC26Y-00001\nBF26Y-00001'), ['BA26Y-00001', 'BC26Y-00001', 'BF26Y-00001']);
  assert.deepEqual(splitPoRefs('NC26Y-00008/NC26Y-00016'), ['NC26Y-00008', 'NC26Y-00016']);
  assert.deepEqual(splitPoRefs('bd26y-00023'), ['bd26y-00023']);
  assert.deepEqual(splitPoRefs('LIL/SBPDCL/RDSS/GI Fabrication Material/2025-26/072'), ['LIL/SBPDCL/RDSS/GI Fabrication Material/2025-26/072']);
  assert.deepEqual(splitPoRefs('117, 118/123/PR/NBPDCL/2025'), ['117, 118/123/PR/NBPDCL/2025']);
  for (const blank of ['', '0', '(PO not entered)', '  ', '#N/A']) assert.deepEqual(splitPoRefs(blank), []);
  assert.equal(poKey(' bd26y- 00023 '), 'BD26Y-00023');
});

test('PO refs that are not PO numbers are flagged', () => {
  assert.equal(isPoNumber('BD26Y-00023'), true);
  assert.equal(isPoNumber('<tapassaha@umpesl.com>/22/07/2026, 17:10'), false);
  assert.equal(isPoNumber('UMPESLPO_BY_MAIL_LOA_ May 13, 2026'), false);
  assert.equal(isPoNumber('PLANING 67&68 IS10%_STOCK'), false);
});

test('order label: Laser POs show (State – project); missing state is visible; others only the PO', () => {
  assert.equal(orderLabel('BD26Y-00023', 'Laser Power & Infra Limited', 'Assam', 'AIIB - BONGAIGAON'), 'BD26Y-00023 (Assam – AIIB - BONGAIGAON)');
  assert.equal(orderLabel('BW26Y-00001', 'Laser Power & Infra Limited', null, null), 'BW26Y-00001 (State missing)');
  assert.equal(orderLabel('LIL/072', 'LANARSY INFRA LIMITED', 'Bihar', 'Banka'), 'LIL/072');
});

test('app order is linked, never duplicated; dispatch matching by PO', () => {
  assert.equal(linkStatus(12), 'LINKED_APP_ORDER');
  assert.equal(linkStatus(null), 'LEGACY_ONLY');
  assert.equal(dispatchStatus([], null, null), 'PO_TO_BE_UPDATED');
  assert.equal(dispatchStatus(['BD26Y-00023'], 7, 3), 'MATCHED_APP_ORDER');
  assert.equal(dispatchStatus(['CD25625-001'], null, 3), 'MATCHED_PAST_ORDER');
  assert.equal(dispatchStatus(['X'], null, null), 'PO_TO_BE_UPDATED');
});

test('movement types and direction', () => {
  assert.deepEqual(moveType('GAL OUT'), { type: 'GAL OUT', process: 'GALVANISING', direction: 'OUT' });
  assert.deepEqual(moveType('re-gi in'), { type: 'RE-GI IN', process: 'RE-GALVANISING', direction: 'IN' });
  assert.deepEqual(moveType('SALE'), { type: 'SALE', process: null, direction: 'OUT' });
  assert.equal(moveType('').type, 'OTHER');
  assert.equal(stdKg(280, 1.181), 330.68);
  assert.equal(stdKg(280, null), null);
});

test('job-work opening balance: positive provisional, negative and zero not loaded', () => {
  assert.deepEqual(openingBalanceDecision(54, 680.4), { load: true, status: 'PROVISIONAL' });
  const neg = openingBalanceDecision(-214, -367.01);
  assert.equal(neg.load, false);
  assert.match((neg as { reason: string }).reason, /Negative/);
  assert.equal(openingBalanceDecision(0, 0).load, false);
  assert.equal(openingBalanceDecision(10, -5).load, false, 'negative kg is an exception even with positive pcs');
  assert.equal(openingBalanceDecision(null, null).load, false);
});

test('job card status as of the snapshot', () => {
  assert.deepEqual(jobCardStatus('2025-09-19', '2025-09-20', '2025-09-20', '2026-11-28'), { status: 'RETURNED', turnaroundDays: 1, lateDays: 0 });
  assert.deepEqual(jobCardStatus('2025-09-19', '2025-09-20', '2025-09-25', '2026-11-28'), { status: 'RETURNED_LATE', turnaroundDays: 6, lateDays: 5 });
  assert.deepEqual(jobCardStatus('2026-11-20', '2026-11-30', null, '2026-11-28'), { status: 'OPEN', turnaroundDays: null, lateDays: null });
  assert.deepEqual(jobCardStatus('2026-11-01', '2026-11-08', null, '2026-11-28'), { status: 'OPEN_PAST_TARGET', turnaroundDays: null, lateDays: 20 });
  assert.equal(jobCardStatus(null, null, null, '2026-11-28').status, 'NOT_DATED');
});

test('indent ref: CIND no, stock categories', () => {
  assert.deepEqual(indentRef('CIND158/25-26'), { category: 'INDENT', indentNo: 'CIND158/25-26', note: null });
  assert.equal(indentRef('CIND 140/25-26 (part)').indentNo, 'CIND140/25-26');
  assert.equal(indentRef('OLD STOCK').category, 'OLD STOCK');
  assert.equal(indentRef('OLD RM').category, 'OLD RM');
  assert.equal(indentRef('HOLD').category, 'HOLD');
  assert.equal(indentRef('').category, 'NONE');
  assert.equal(indentRef('RAKHI MADAM').category, 'OTHER');
});

test('quantity / flag cells: sheet errors are TBC, never zero', () => {
  assert.equal(qtyCell('#N/A'), 'TBC');
  assert.equal(qtyCell(''), null);
  assert.equal(qtyCell('1,250'), 1250);
  assert.equal(flagCell('Y'), 'YES');
  assert.equal(flagCell('INSP NOT REQUIRED'), 'NOT_REQUIRED');
  assert.equal(flagCell('145'), 'TBC');
  assert.equal(flagCell(''), null);
});

test('history views: unique keys, every order-page view has an order scope', () => {
  const keys = HIST_VIEWS.map((v) => v.key);
  assert.equal(new Set(keys).size, keys.length);
  for (const v of HIST_VIEWS) {
    assert.equal(new Set(v.cols.map((c) => c.key)).size, v.cols.length, `${v.key}: duplicate column`);
    if (v.orderScope) assert.match(v.orderScope, /\$order/);
  }
});
