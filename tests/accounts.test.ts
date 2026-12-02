import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addDays, fyMonths, fyOf, nextMonthly, weekStart } from '../src/lib/accounts/dates';
import { applyScenario, buildCashFlow, cashAlertText, expectedCollection, forecastVsActual, limitUtilisation, monthlyFlows, paymentPattern, redWeeksWithin, type Flow } from '../src/lib/accounts/cashflow';
import { complianceDueDates, dueItem, dueStrip, expiryAlert, looksLikeAccountNo, parseDaysList, sumInsuredCheck, overTransitLimit } from '../src/lib/accounts/registers';
import { groupCompanyOf, groupPriceCheck, groupReconDiffs, matchStatement, parseStatement, planCan, threeWay, variance } from '../src/lib/accounts/matching';
import { CAPABILITIES, can, navSectionsFor, pathCapability } from '../src/lib/auth/permissions';
import { ROLES } from '../src/lib/auth/session';

test('dates: week start, monthly, FY', () => {
  assert.equal(weekStart('2026-12-02'), '2026-11-30'); // Wednesday -> Monday
  assert.equal(nextMonthly('2026-12-02', 7), '2026-12-07');
  assert.equal(nextMonthly('2026-12-08', 7), '2027-01-07');
  assert.equal(nextMonthly('2027-02-01', 31), '2027-02-28');
  assert.equal(fyOf('2026-12-02'), '2026-27');
  assert.equal(fyOf('2027-03-31'), '2026-27');
  assert.deepEqual(fyMonths('2026-27').slice(0, 2), ['2026-04-01', '2026-05-01']);
  assert.equal(fyMonths('2026-27')[11], '2027-03-01');
});

test('cash flow: weeks, red weeks below minimum cash, funding gap', () => {
  const flows: Flow[] = [
    { date: '2026-12-03', direction: 'IN', category: 'RECEIVABLE', amount: 100 },
    { date: '2026-12-09', direction: 'OUT', category: 'SALARY', amount: 500 },
    { date: '2026-11-20', direction: 'OUT', category: 'SUPPLIER', amount: 50 }, // overdue -> week 1
    { date: '2027-06-01', direction: 'IN', category: 'RECEIVABLE', amount: 999 }, // beyond 13 weeks
  ];
  const r = buildCashFlow({ today: '2026-12-02', opening: 1000, minCash: 600, flows });
  assert.equal(r.weeks.length, 13);
  assert.equal(r.weeks[0].start, '2026-11-30');
  assert.equal(r.weeks[0].closing, 1050);
  assert.equal(r.weeks[1].closing, 550);
  assert.ok(r.weeks[1].red);
  assert.equal(r.weeks[1].gap, 50);
  assert.deepEqual(r.redWeeks.slice(0, 2), [2, 3]);
  assert.equal(redWeeksWithin(r, 4).length, 3);
  assert.match(cashAlertText(r, 4) ?? '', /red week/);
  const noMin = buildCashFlow({ today: '2026-12-02', opening: 0, minCash: null, flows });
  assert.equal(noMin.redWeeks.length, 0); // minimum cash pending -> no red weeks
  assert.equal(cashAlertText(noMin, 4), null);
});

test('cash flow: client payment pattern, scenarios, recurring flows, limits, forecast vs actual', () => {
  const p = paymentPattern([
    { client: 'Laser', invoiceDate: '2026-09-01', receiptDate: '2026-10-16' },
    { client: 'laser ', invoiceDate: '2026-10-01', receiptDate: '2026-11-15' },
  ]);
  assert.equal(p.get('LASER'), 45);
  assert.deepEqual(expectedCollection({ client: 'Laser', billDate: '2026-11-20', dueDate: null }, p, 30, '2026-12-02'), { date: '2027-01-04', basis: 'client pays in ~45 days' });
  assert.equal(expectedCollection({ client: 'X', billDate: '2026-10-01', dueDate: '2026-10-31' }, p, 30, '2026-12-02').date, '2026-12-02');
  const s = applyScenario([{ date: '2026-12-10', direction: 'IN', category: 'RECEIVABLE', amount: 100 }, { date: '2026-12-10', direction: 'IN', category: 'LC_BOE', amount: 100, firm: true }], { inflowShiftDays: 21, inflowPct: 80 });
  assert.equal(s[0].date, '2026-12-31');
  assert.equal(s[0].amount, 80);
  assert.equal(s[1].amount, 100);
  assert.equal(monthlyFlows('2026-12-02', '2027-03-01', 7, { direction: 'OUT', category: 'SALARY', amount: 1 }).length, 3);
  assert.deepEqual(limitUtilisation({ kind: 'CC', limit: 1000, balance: -250 }), { drawn: 250, pct: 25, headroom: 750 });
  assert.equal(limitUtilisation({ kind: 'CURRENT', limit: null, balance: 5 }).pct, null);
  const fa = forecastVsActual([{ start: '2026-11-23', end: '2026-11-29', closing: 100 }], () => 90);
  assert.equal(fa[0].diff, -10);
  assert.equal(fa[0].diffPct, -10);
});

test('registers: expiry alerts 90/60/30, management at 15, expired red', () => {
  assert.equal(expiryAlert('2026-11-30', '2026-12-02').level, 'EXPIRED');
  assert.equal(expiryAlert('2026-12-10', '2026-12-02').level, 'MGMT');
  assert.equal(expiryAlert('2026-12-30', '2026-12-02').level, 'D30');
  assert.equal(expiryAlert('2027-01-25', '2026-12-02').level, 'D60');
  assert.equal(expiryAlert('2027-02-20', '2026-12-02').level, 'D90');
  assert.equal(expiryAlert('2027-12-20', '2026-12-02').level, 'OK');
  assert.equal(expiryAlert(null, '2026-12-02').level, 'NO_DATE');
  assert.deepEqual(parseDaysList('90, 60,30'), [90, 60, 30]);
  assert.ok(looksLikeAccountNo('SBI 3012 4455 6678'));
  assert.ok(!looksLikeAccountNo('SBI CC Kolkata'));
  assert.deepEqual(sumInsuredCheck(80, 100), { status: 'UNDER_INSURED', shortBy: 20, coverPct: 80 });
  assert.equal(sumInsuredCheck(120, 100).status, 'OK');
  assert.ok(overTransitLimit(60, 50) && !overTransitLimit(60, null));
});

test('compliance calendar + due dates strip', () => {
  const gstr3b = { id: 1, code: 'GSTR3B', name: 'GSTR-3B', frequency: 'MONTHLY', dueDay: 20, dueMonths: null };
  assert.deepEqual(complianceDueDates(gstr3b, '2026-12-02', '2027-01-31'), [{ period: '2026-11', due: '2026-12-20' }, { period: '2026-12', due: '2027-01-20' }]);
  const itc04 = { id: 2, code: 'ITC04', name: 'ITC-04', frequency: 'HALF_YEARLY', dueDay: 25, dueMonths: '4,10' };
  assert.deepEqual(complianceDueDates(itc04, '2026-12-02', '2027-12-31').map((d) => d.due), ['2027-04-25', '2027-10-25']);
  const items = [
    dueItem('2026-12-20', '2026-12-02', { kind: 'STATUTORY', title: 'GSTR-3B', trigger: 'File', href: '/x' }),
    dueItem('2026-11-28', '2026-12-02', { kind: 'LICENCE', title: 'Fire NOC', trigger: 'Renew', href: '/x' }),
    dueItem('2026-12-05', '2026-12-02', { kind: 'BANK', title: 'BG', trigger: 'Extend', href: '/x' }),
  ];
  const s = dueStrip(items, '2026-12-02', 14);
  assert.deepEqual(s.map((i) => i.title), ['Fire NOC', 'BG']);
  assert.ok(s[0].overdue);
});

test('three-way match PO <-> GRN <-> bill', () => {
  const tol = { qtyPct: 1, ratePct: 1 };
  assert.equal(threeWay({ poNo: 'P1', poQty: 100, poRate: 50, grnQty: 100, billQty: 100, billAmount: 5000 }, tol).status, 'MATCHED');
  assert.equal(threeWay({ poNo: 'P1', poQty: 100, poRate: 50, grnQty: 100, billQty: 100, billAmount: 5200 }, tol).status, 'RATE_MISMATCH');
  assert.equal(threeWay({ poNo: 'P1', poQty: 100, poRate: 50, grnQty: 80, billQty: 100, billAmount: 5000 }, tol).status, 'BILL_OVER_GRN');
  assert.equal(threeWay({ poNo: 'P1', poQty: 100, poRate: 50, grnQty: 0, billQty: 100, billAmount: 5000 }, tol).status, 'NO_GRN');
  assert.equal(threeWay({ poNo: 'P1', poQty: 100, poRate: 50, grnQty: 60, billQty: null, billAmount: null }, tol).status, 'NO_BILL');
  assert.equal(threeWay({ poNo: 'P1', poQty: 100, poRate: 50, grnQty: 60, billQty: 60, billAmount: 3000 }, tol).status, 'PART_GRN');
  assert.equal(threeWay({ poNo: null, poQty: null, poRate: null, grnQty: null, billQty: 5, billAmount: 10 }, tol).status, 'NO_PO');
});

test('payment plan maker-checker', () => {
  const sub = { status: 'SUBMITTED' as const, preparedById: 7 };
  assert.equal(planCan('approve', sub, { id: 1, role: 'Admin' }), null);
  assert.match(planCan('approve', sub, { id: 7, role: 'Admin' }) ?? '', /Maker-checker/);
  assert.match(planCan('approve', sub, { id: 2, role: 'Accounts' }) ?? '', /Only Puja/);
  assert.equal(planCan('edit', { status: 'DRAFT', preparedById: 7 }, { id: 2, role: 'Accounts' }), null);
  assert.ok(planCan('edit', { status: 'APPROVED', preparedById: 7 }, { id: 2, role: 'Accounts' }));
  assert.ok(planCan('edit', { status: 'DRAFT', preparedById: 7 }, { id: 2, role: 'Viewer' }));
  assert.equal(planCan('markPaid', { status: 'APPROVED', preparedById: 7 }, { id: 2, role: 'Accounts' }), null);
});

test('bank reconciliation matching + statement parsing', () => {
  const { rows, errors } = parseStatement('Date,Narration,Ref,Debit,Credit\n03/12/2026,NEFT LASER INV-12,UTR1,,1000\n04-12-2026,Chq 55,,500,\nbad,line');
  assert.equal(rows.length, 2);
  assert.equal(rows[0].date, '2026-12-03');
  assert.equal(errors.length, 1);
  const m = matchStatement(
    [{ id: 1, ...rows[0] }, { id: 2, ...rows[1] }],
    [
      { key: 'R1', date: '2026-12-02', amount: 1000, ref: 'INV-12', label: 'r' },
      { key: 'P1', date: '2026-12-10', amount: -500, ref: null, label: 'p' },
    ],
    3,
  );
  assert.deepEqual(m, [{ lineId: 1, key: 'R1', how: 'REF' }]);
});

test('budget variance + group price / recon', () => {
  assert.deepEqual(variance(100, 115, 10), { diff: 15, pct: 15, flagged: true });
  assert.equal(variance(100, 105, 10).flagged, false);
  assert.equal(variance(100, null, 10).flagged, false);
  assert.equal(groupPriceCheck({ rate: 107, cost: 100, basisRate: null, minVaPct: 8 }).result, 'BELOW_MIN_VA');
  assert.equal(groupPriceCheck({ rate: 112, cost: 100, basisRate: null, minVaPct: 8 }).result, 'OK');
  assert.equal(groupPriceCheck({ rate: 112, cost: 100, basisRate: 120, minVaPct: 8 }).result, 'BELOW_BASIS');
  assert.deepEqual(groupReconDiffs({ app: 100, tally: 100, theirs: -100 }), { appVsTally: 0, tallyVsTheirs: 0, matched: true });
  assert.equal(groupReconDiffs({ app: 100, tally: 90, theirs: null }).appVsTally, 10);
  const cos = [{ name: 'Laser Power & Infra Limited', aliases: 'Laser Power' }, { name: 'G.M. Dalui', aliases: 'GM Dalui,GMD' }];
  assert.equal(groupCompanyOf('LASER POWER & INFRA LTD', cos)?.name, 'Laser Power & Infra Limited');
  assert.equal(groupCompanyOf('Sinha Galvanisers', cos), null);
  assert.equal(groupCompanyOf('GM DALUI', cos)?.name, 'G.M. Dalui');
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
});

test('Accounts role: own login view, money + billing, edits the Accounts area, no approvals, no shop floor', () => {
  assert.ok((ROLES as readonly string[]).includes('Accounts'));
  for (const cap of ['money.view', 'billing.view', 'billing.edit', 'accounts.edit'] as const) assert.ok(can('Accounts', cap), cap);
  for (const cap of ['accounts.approve', 'production.edit', 'orders.edit', 'settings.edit', 'users.manage'] as const) assert.ok(!can('Accounts', cap), cap);
  assert.ok(!can('Production', 'accounts.edit') && !can('Viewer', 'accounts.edit'));
  assert.deepEqual(navSectionsFor('Accounts').sections, ['orders', 'admin']);
  assert.equal(pathCapability('/accounts/banking'), 'billing.view');
  assert.ok('accounts.approve' in CAPABILITIES);
});
