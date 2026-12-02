import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openingCost, parseSplit, tagState } from '../src/lib/accounts/orderMapping';
import { advanceBalance, intimationText, msmeCovered, msmeStatus, reminderToday, shortPaySplit, stockStatementDues } from '../src/lib/accounts/payablesDetail';
import { galvBasisQty, galvDeductions, matchJobBill } from '../src/lib/accounts/billMatch';
import { contractorGate, creditVsBooks, expectedTds, itc04Status, normInv, parse2bJson, parseImportRows, purchasesVs2B, salesVsDispatch, toYmd, zincFifo } from '../src/lib/accounts/gstChecks';
import { parseDays, reminderStagesDue, reminderText } from '../src/lib/orderExec/ldCredit';
import { planDelivery } from '../src/lib/scheduler/delivery';

test('opening cost: only non-ETC items before the as-on date, grouped by head', () => {
  const r = openingCost(
    [
      { category: 'RM', basis: 'ACTUAL', date: '2026-11-10', amount: 1000, kg: 20 },
      { category: 'RM', basis: 'ACTUAL', date: '2026-11-30', amount: 500, kg: 10 },
      { category: 'GALV', basis: 'STANDARD', date: '2026-11-20', amount: 200 },
      { category: 'RM', basis: 'ACTUAL', date: '2026-12-01', amount: 999 }, // on the as-on date: not opening
      { category: 'FAB', basis: 'ETC', date: '2026-11-01', amount: 777 }, // estimate to complete never counts
    ],
    '2026-12-01',
  );
  assert.equal(r.total, 1700);
  assert.deepEqual(r.byHead.map((h) => [h.head, h.amount, h.lines]), [['RM', 1500, 2], ['GALV', 200, 1]]);
});

test('voucher split: shares must add to 100 %, no duplicate orders', () => {
  assert.deepEqual(parseSplit([{ orderId: 5, pct: 60 }, { orderId: 7, pct: 40 }]), [{ orderId: 5, share: 0.6 }, { orderId: 7, share: 0.4 }]);
  assert.throws(() => parseSplit([{ orderId: 5, pct: 60 }]), /100 %/);
  assert.throws(() => parseSplit([{ orderId: 5, pct: 50 }, { orderId: 5, pct: 50 }]), /twice/);
  assert.equal(tagState([{ orderId: 1, share: 1 }], []), 'TAGGED');
  assert.equal(tagState(undefined, [{ orderId: 1, share: 1 }]), 'SUGGESTED');
  assert.equal(tagState([], []), 'UNMAPPED');
});

test('short-payment split: explained within tolerance, unexplained remainder', () => {
  const a = shortPaySplit({ billAmount: 100000, received: 95000, tds: 2000, gstTds: 2000, retention: 1000 }, 10);
  assert.equal(a.short, 5000);
  assert.equal(a.status, 'EXPLAINED');
  const b = shortPaySplit({ billAmount: 100000, received: 95000, tds: 2000 }, 10);
  assert.equal(b.status, 'UNEXPLAINED');
  assert.equal(b.unexplained, 3000);
  assert.equal(shortPaySplit({ billAmount: 100, received: 100 }, 10).status, 'PAID_FULL');
  assert.equal(shortPaySplit({ billAmount: 100, received: 0 }, 10).status, 'OPEN');
  assert.equal(shortPaySplit({ billAmount: 1000, received: 900, ld: 200 }, 10).status, 'OVER_EXPLAINED');
});

test('MSME day-45: amber from day 40, due on day 45, overdue after; medium not covered', () => {
  assert.equal(msmeStatus('2026-10-01', '2026-11-05', 45, 40).level, 'OK'); // day 35
  const amber = msmeStatus('2026-10-01', '2026-11-10', 45, 40); // day 40
  assert.equal(amber.level, 'AMBER');
  assert.equal(amber.dueDate, '2026-11-15');
  assert.equal(msmeStatus('2026-10-01', '2026-11-15', 45, 40).level, 'DUE_TODAY');
  assert.equal(msmeStatus('2026-10-01', '2026-11-16', 45, 40).level, 'OVERDUE');
  assert.equal(msmeCovered('MICRO'), true);
  assert.equal(msmeCovered('MEDIUM'), false);
});

test('payment intimation text, advances, stock statement dues, reminder days', () => {
  const t = intimationText({ party: 'Sinha Galvanisers', amount: 125000, paidOn: '2026-12-02', payRef: 'UTR123', bills: ['SG/101', 'SG/102'] });
  assert.match(t, /Rs 1,25,000 on 02-12-2026 \(ref\. UTR123\)/);
  assert.match(t, /SG\/101, SG\/102/);
  assert.match(t, /Ceebuild Company \(P\) Ltd\./);
  assert.deepEqual(advanceBalance({ amount: 1000, adjusted: 400 }), { balance: 600, status: 'OPEN' });
  assert.equal(advanceBalance({ amount: 1000, adjusted: 1000 }).status, 'ADJUSTED');
  const d = stockStatementDues('2026-12-02', 10);
  assert.ok(d.some((x) => x.period === '2026-11' && x.dueDate === '2026-12-10'));
  assert.ok(d.some((x) => x.period === '2026-10' && x.dueDate === '2026-11-10'));
  assert.equal(stockStatementDues('2027-02-02', 31).find((x) => x.period === '2027-01')!.dueDate, '2027-02-28');
  assert.equal(reminderToday('2026-12-05', '2026-12-02', [3, 0]), true);
  assert.equal(reminderToday('2026-12-06', '2026-12-02', [3, 0]), false);
  assert.equal(reminderToday('2026-12-01', '2026-12-02', [3, 0]), true); // overdue keeps reminding
});

test('collection reminders start 7 days before the due date', () => {
  const days = parseDays('-7,0,7,15,30');
  assert.deepEqual(days, [-7, 0, 7, 15, 30]);
  const s = reminderStagesDue('2026-12-10', '2026-12-03', days, 30, 60);
  assert.deepEqual(s.map((x) => [x.stage, x.dueOn]), [['D-7', '2026-12-03']]);
  const txt = reminderText({ client: 'X', invoiceNo: 'CB/1', invoiceDate: '2026-11-10', amount: 1000, dueOn: '2026-12-03', daysPastDue: -7, poNumber: 'PO1' });
  assert.match(txt, /falls due on 10-12-2026/);
});

test('galvaniser bill: pick-up above norm and shortage deducted; three-way result', () => {
  const ded = galvDeductions({ blackSentKg: 10000, blackReturnedKg: 9900, galvReceivedKg: 10400, normPct: 3.8, lossPct: 0, lotsClosed: true }, 4.03, 60);
  const pick = ded.find((d) => d.code === 'PICKUP')!;
  assert.equal(pick.kg, 123.8); // 10400 − 9900 × 1.038
  assert.equal(pick.amount, 498.91);
  const short = ded.find((d) => d.code === 'SHORTAGE')!;
  assert.equal(short.kg, 100);
  assert.equal(short.amount, 6000);
  assert.equal(galvBasisQty('GALV', { blackReturnedKg: 9900, galvReceivedKg: 10400 }), 10400);
  assert.equal(galvBasisQty('BLACK', { blackReturnedKg: 9900, galvReceivedKg: 10400 }), 9900);
  const m = matchJobBill({ receivedQty: 10400, sentQty: 10000, billedQty: 10400, billedAmount: 41912, contractRate: 4.03, deductions: ded, tol: { qtyPct: 1, ratePct: 1 } });
  assert.equal(m.status, 'DIFFERENCE');
  assert.equal(m.debitNote, 6498.91);
  const ok = matchJobBill({ receivedQty: 10000, sentQty: 10000, billedQty: 10000, billedAmount: 40300, contractRate: 4.03, deductions: [], tol: { qtyPct: 1, ratePct: 1 } });
  assert.equal(ok.status, 'MATCHED');
  assert.equal(ok.debitNote, 0);
  const over = matchJobBill({ receivedQty: 10000, sentQty: 10000, billedQty: 10500, billedAmount: 42315, contractRate: 4.03, deductions: [], tol: { qtyPct: 1, ratePct: 1 } });
  assert.equal(over.status, 'DIFFERENCE');
  assert.equal(over.deductions[0].code, 'QTY');
  assert.equal(matchJobBill({ receivedQty: 0, sentQty: 5000, billedQty: 5000, billedAmount: 1, contractRate: null, deductions: [], tol: { qtyPct: 1, ratePct: 1 } }).status, 'NO_RECEIPT');
  // open lot (not closed): no shortage deduction, no pick-up without a norm
  assert.equal(galvDeductions({ blackSentKg: 1000, blackReturnedKg: 500, galvReceivedKg: 520, normPct: null, lossPct: 0, lotsClosed: false }, 4, 60).length, 0);
});

test('import parsing: 2B rows by header, 2B JSON, 26AS rows, dates', () => {
  const rows = [
    ['Goods and Services Tax - GSTR-2B'],
    ['GSTIN of supplier', 'Trade/Legal name', 'Invoice number', 'Invoice type', 'Invoice Date', 'Invoice Value(₹)', 'Place of supply', 'Taxable Value (₹)', 'Integrated Tax(₹)', 'Central Tax(₹)', 'State/UT Tax(₹)', 'Cess(₹)'],
    ['19AABCS1234A1Z5', 'SINHA GALV', 'SG/0101', 'Regular', '05-11-2026', '118000', 'West Bengal', '100,000', '0', '9000', '9000', '0'],
  ];
  const r = parseImportRows('GSTR2B', rows);
  assert.equal(r.lines.length, 1);
  assert.deepEqual([r.lines[0].partyId, r.lines[0].docNo, r.lines[0].docDate, r.lines[0].taxable, r.lines[0].tax], ['19AABCS1234A1Z5', 'SG/0101', '2026-11-05', 100000, 18000]);
  const j = parse2bJson({ data: { docdata: { b2b: [{ ctin: '19AAA', trdnm: 'A', inv: [{ inum: '7', dt: '01-11-2026', val: 118, txval: 100, igst: 18 }] }], cdnr: [{ ctin: '19AAA', nt: [{ ntnum: 'CN1', dt: '02-11-2026', txval: 10, igst: 1.8 }] }] } } });
  assert.equal(j.length, 2);
  assert.equal(j[1].taxable, -10);
  const a = parseImportRows('AS26', [['Sr. No.', 'Name of Deductor', 'TAN of Deductor', 'Section', 'Transaction Date', 'Amount Paid / Credited', 'Tax Deducted', 'TDS Deposited'], ['1', 'LASER POWER & INFRA LIMITED', 'CALL01234A', '194C', '15-Nov-2026', '500000', '10000', '10000']]);
  assert.deepEqual([a.lines[0].partyId, a.lines[0].section, a.lines[0].docDate, a.lines[0].tax], ['CALL01234A', '194C', '2026-11-15', 10000]);
  assert.equal(toYmd('11-2026'), '2026-11-01');
  assert.equal(normInv('SG/0101'), normInv('SG-101'));
});

test('purchases vs 2B and sales vs dispatch', () => {
  const books = [
    { key: 'a', gstin: '19AAA', party: 'A', invoiceNo: 'SG/0101', date: '2026-11-05', taxable: 100000 },
    { key: 'b', gstin: '19BBB', party: 'B', invoiceNo: '55', date: '2026-11-06', taxable: 5000 },
    { key: 'c', gstin: null, party: 'C', invoiceNo: '9', date: '2026-11-06', taxable: 50 },
  ];
  const twoB = [
    { partyId: '19AAA', partyName: 'A', docNo: 'SG-101', docDate: null, section: null, amount: null, taxable: 100005, tax: null },
    { partyId: '19ZZZ', partyName: 'Z', docNo: '1', docDate: null, section: null, amount: null, taxable: 10, tax: null },
  ];
  const r = purchasesVs2B(books, twoB, 10);
  assert.deepEqual(r.map((x) => x.status).sort(), ['MATCHED', 'NOT_IN_2B', 'NOT_IN_BOOKS', 'NO_GSTIN']);
  const sd = salesVsDispatch(
    [
      { id: 1, orderId: 1, date: '2026-11-02', invoiceNos: ['CB/26-27/001'], kg: 1000 },
      { id: 2, orderId: 1, date: '2026-11-03', invoiceNos: [], kg: 500 },
      { id: 3, orderId: 1, date: '2026-11-04', invoiceNos: ['CB/26-27/003'], kg: 800 },
    ],
    [
      { voucherNo: 'CB/26-27/001', date: '2026-11-02', party: 'L', kg: 1000.5, taxable: 70000 },
      { voucherNo: 'CB/26-27/002', date: '2026-11-02', party: 'L', kg: 10, taxable: 700 },
    ],
    1,
  );
  assert.deepEqual(sd.map((x) => x.status), ['MATCHED', 'DISPATCH_NO_INVOICE', 'INVOICE_NOT_IN_TALLY', 'TALLY_INVOICE_NO_DISPATCH']);
});

test('TDS / GST-TDS credit vs books; expected TDS 194C / 194Q', () => {
  const r = creditVsBooks([{ party: 'Laser Power & Infra Limited', amount: 10000 }, { party: 'UPCL', amount: 500 }], [{ partyId: 'CALL01234A', party: 'LASER POWER AND INFRA LTD', amount: 9000 }, { partyId: 'X', party: 'Other Client', amount: 100 }], 10);
  assert.deepEqual(r.map((x) => x.status), ['SHORT_IN_PORTAL', 'NOT_IN_PORTAL', 'NOT_IN_BOOKS']);
  assert.deepEqual(expectedTds([20000, 25000], { section: '194C', ratePct: 2, singleLimit: 30000, aggLimit: 100000, excessOnly: false }).applies, false);
  const c = expectedTds([40000, 25000], { section: '194C', ratePct: 2, singleLimit: 30000, aggLimit: 100000, excessOnly: false });
  assert.equal(c.tds, 800); // only the bill above the single limit
  const q = expectedTds([3000000, 2500000], { section: '194Q', ratePct: 0.1, singleLimit: null, aggLimit: 5000000, excessOnly: true });
  assert.equal(q.base, 500000);
  assert.equal(q.tds, 500);
});

test('contractor PF / ESI gate blocks approval', () => {
  const docs = [
    { docType: 'PF', validTo: '2027-03-31' },
    { docType: 'ESI', validTo: null },
    { docType: 'LABOUR_LICENCE', validTo: '2026-12-31' },
  ];
  const ok = contractorGate({ wageMonth: '2026-11-01', billDate: '2026-12-05', pfChallanNo: 'TRRN1', pfPaidOn: '2026-12-04', esiChallanNo: 'E1', esiPaidOn: '2026-12-04', esiApplicable: true, docs });
  assert.deepEqual(ok, []);
  const bad = contractorGate({ wageMonth: '2026-11-01', billDate: '2026-12-05', pfChallanNo: null, pfPaidOn: null, esiChallanNo: 'E1', esiPaidOn: '2026-10-01', esiApplicable: true, docs: docs.slice(0, 2) });
  assert.equal(bad.length, 3);
  assert.ok(bad.some((p) => /labour licence/i.test(p)));
  assert.ok(bad.some((p) => /PF challan/.test(p)));
  assert.ok(bad.some((p) => /ESI challan paid 2026-10-01/.test(p)));
  assert.equal(contractorGate({ wageMonth: '2026-11-01', billDate: '2026-12-05', pfChallanNo: 'T', pfPaidOn: '2026-12-01', esiChallanNo: null, esiPaidOn: null, esiApplicable: false, docs }).length, 0);
});

test('ITC-04: 1-year return limit with alert window; zinc FIFO', () => {
  assert.equal(itc04Status('2025-12-20', '2026-12-02', 100, 365, 30).level, 'ALERT');
  assert.equal(itc04Status('2025-11-20', '2026-12-02', 100, 365, 30).level, 'OVERDUE');
  assert.equal(itc04Status('2025-11-20', '2026-12-02', 0, 365, 30).level, 'RETURNED');
  assert.equal(itc04Status('2026-06-01', '2026-12-02', 5, 365, 30).level, 'OK');
  const f = zincFifo([{ id: 2, date: '2026-02-01', kg: 100 }, { id: 1, date: '2026-01-01', kg: 100 }], 150);
  assert.deepEqual(f.map((x) => [x.id, x.balance]), [[1, 0], [2, 50]]);
});

test('scheduler delivery: accounts due reminders stay unsent while auto-send is OFF', () => {
  const p = planDelivery('accounts-due-reminders', { date: '2026-12-02', count: 2, overdue: 1, text: 'Accounts due items' }, { autoSend: false, mailTo: ['a@b.com'], whatsappTo: [] });
  assert.equal(p.send, false);
  assert.match(String(p.reason), /auto-send OFF/);
  assert.equal(planDelivery('accounts-due-reminders', { count: 0, text: '' }, { autoSend: true, mailTo: ['a@b.com'], whatsappTo: [] }).send, false);
  assert.equal(planDelivery('accounts-due-reminders', { count: 1, overdue: 0, text: 'x' }, { autoSend: true, mailTo: ['a@b.com'], whatsappTo: [] }).send, true);
});
