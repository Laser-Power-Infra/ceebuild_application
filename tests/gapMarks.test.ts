import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ageBucket, ageDays, ageGaps, gapLevel, gapMail, gapState, GK, markKey, summariseGaps, type GapItem } from '../src/lib/finance/gapMarks';
import { isCashPayment, payMode, SYNC_MAP, mapSyncRows } from '../src/lib/finance/tallySyncMap';
import { TALLY_REPORTS, mapTallyRow } from '../src/lib/finance/tally';
import { DELIVERABLE_JOBS, planDelivery } from '../src/lib/scheduler/delivery';

test('gap ageing: days, bucket, level', () => {
  assert.equal(ageDays('2026-11-06', '2026-12-06'), 30);
  assert.equal(ageDays(null, '2026-12-06'), null);
  assert.equal(ageBucket(3), '0-7');
  assert.equal(ageBucket(30), '8-30');
  assert.equal(ageBucket(31), '31-90');
  assert.equal(ageBucket(200), '>90');
  assert.equal(ageBucket(null), 'no date');
  const o = { warnDays: 7, escalateDays: 30 };
  assert.equal(gapLevel(5, 'OPEN', o), 'new');
  assert.equal(gapLevel(10, 'OPEN', o), 'ageing');
  assert.equal(gapLevel(31, 'OPEN', o), 'escalated');
  assert.equal(gapLevel(31, 'MARKED', o), 'marked');
  assert.equal(gapLevel(1, 'STILL_OPEN', o), 'escalated');
});

test('fixed in Tally: waiting until the next load of its reports, then still open', () => {
  const m = { status: 'FIXED', remark: 'Corrected head', markedBy: 'Puja', markedAt: '2026-12-05T10:00:00.000Z' };
  assert.equal(gapState(null, null), 'OPEN');
  assert.equal(gapState(m, null), 'MARKED');
  assert.equal(gapState(m, '2026-12-05T09:00:00.000Z'), 'MARKED');
  assert.equal(gapState(m, '2026-12-06T02:00:00.000Z'), 'STILL_OPEN');
});

test('register summary and monthly mail', () => {
  const g = (check: string, key: string, date: string | null, amount: number): GapItem => ({ check, checkLabel: check, key, date, party: 'P', ref: key, text: 'gap', amount, href: '/accounts/tally' });
  const marks = new Map([[markKey('cash', GK.cash({ kind: 'X', source: 'App', ref: 'CB-1', who: null, date: '2026-12-01' })), { status: 'FIXED', remark: 'bill got', markedBy: 'A', markedAt: '2026-12-02T00:00:00.000Z' }]]);
  const aged = ageGaps(
    [g('wronghead', 'P1', '2026-10-01', 90000), g('wronghead', 'P2', '2026-12-04', 1000), g('cash', 'X:App:CB-1:2026-12-01', '2026-12-01', 6000), g('gstr7', 'NOT_IN_BOOKS:X', null, 500)],
    marks,
    { today: '2026-12-06', warnDays: 7, escalateDays: 30, lastLoadOf: () => null },
  );
  const s = summariseGaps(aged);
  assert.equal(s.open, 3);
  assert.equal(s.marked, 1);
  assert.equal(s.escalated, 1);
  assert.equal(s.buckets['>90'].n + s.buckets['31-90'].n, 1);
  assert.equal(s.buckets['no date'].n, 1);
  const mail = gapMail(aged, { month: '2026-11', baseUrl: 'https://app.example/', escalateDays: 30, notLoaded: ['Bank statement'] });
  assert.match(mail.subject, /3 open, 1 escalated/);
  assert.match(mail.text, /https:\/\/app\.example\/accounts\/tally/);
  assert.match(mail.text, /Not checked \(data not loaded\): Bank statement/);
  const p = planDelivery('accounts-gaps-monthly', { ...mail, marked: s.marked }, { autoSend: false, mailTo: ['x@y.z'], whatsappTo: [] });
  assert.equal(p.send, false);
  assert.match(String(p.reason), /auto-send OFF/);
  assert.ok((DELIVERABLE_JOBS as readonly string[]).includes('accounts-gaps-monthly'));
});

test('T19 payments: cash / bank mode without the ledger name, mapped from the sync DB', () => {
  assert.equal(payMode(null, 'Cash', 'Payment'), 'CASH');
  assert.equal(payMode('NEFT', 'HDFC Bank CC 50200012345678', 'Payment'), 'BANK NEFT');
  assert.equal(payMode(null, 'SBI CA 12345678', 'Payment'), 'BANK');
  assert.equal(payMode('Cheque 123456', 'SBI', null), 'BANK Cheque');
  assert.equal(isCashPayment('CASH', 'Payment'), true);
  assert.equal(isCashPayment('BANK NEFT', 'Payment'), false);
  const m = SYNC_MAP.find((x) => x.code === 'T19')!;
  const [row] = mapSyncRows(m, [{ guid: 'g-9', line_no: 0, alter_id: 5, voucher_no: 'PV-1', voucher_date: '2026-11-03', voucher_type: 'Payment', paid_to_ledger: 'Aanchal', ledger_group: 'Sundry Creditors', bank_ledger: 'Axis Bank 91802001234', amount: 50000, payment_mode: 'RTGS', is_cancelled: 0 }]);
  const r = mapTallyRow('T19', row);
  assert.ok(r.ok);
  if (r.ok) {
    assert.equal(r.row.mode, 'BANK RTGS');
    assert.equal(r.row.party_name, 'Aanchal');
    assert.ok(!JSON.stringify(r.row).includes('91802001234'), 'no account number stored');
  }
  // The sync DB's own columns (22-12-2026): mode is a bare bank / cash, bill_type is not a mode, and the party is kept
  // only for supplier payments – an expense / liability ledger (salaries) is never stored, not even in raw.
  assert.equal(payMode('bank', 'HDFC Bank', 'Payment'), 'BANK');
  assert.equal(payMode('cash', 'Factory Cash', 'FACTORY CASH'), 'CASH');
  assert.equal(payMode('bank', null, 'Payment'), 'BANK');
  assert.equal(payMode('bank', 'SBI Cash Credit A/c', 'Payment'), 'BANK', 'the sync tool says bank: a ledger named Cash Credit is not cash');
  const src = { guid: 'g-10', line_no: 0, alter_id: 6, voucher_no: 'PV-2', voucher_date: '2026-12-03', voucher_type: 'Payment', bank_ledger: 'HDFC Bank', mode: 'bank', bill_type: 'Agst Ref', amount: 100, is_cancelled: 0 };
  const [sup, exp] = mapSyncRows(m, [
    { ...src, paid_to_ledger: 'Sanjay Steel Corporation', ledger_group: 'Sundry Creditors' },
    { ...src, guid: 'g-11', paid_to_ledger: 'Salary A/c', ledger_group: 'Indirect Expenses', bill_type: null },
  ]);
  assert.equal(sup.party_name, 'Sanjay Steel Corporation');
  assert.equal(sup.mode, 'BANK');
  assert.equal(exp.party_name, null);
  assert.equal(exp.mode, 'BANK', 'a bank payment without a bill type still has its mode');
  const stored = mapTallyRow('T19', exp);
  assert.ok(stored.ok && !JSON.stringify(stored.row).includes('Salary'), 'expense ledger name not stored');
  assert.deepEqual(TALLY_REPORTS.T19.fillCols, ['party_name', 'mode']);
});
