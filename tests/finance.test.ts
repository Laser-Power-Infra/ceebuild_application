import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ageing, bucketOf, dueDateOf, overdueDays, payableGroup } from '../src/lib/finance/ageing';
import {
  contractorRatePerKg,
  costOfDispatched,
  daysBlocked,
  earnedProfit,
  interestFor,
  monthTrend,
  projectedProfit,
  purchaseHead,
  refMatches,
  rollUp,
  vaFlag,
  vaPct,
  weightedAvgRate,
  type ContractLine,
} from '../src/lib/finance/profit';
import { forbiddenReport, mapTallyRow, mapTallyRows, parseCsv, parseDate, parseNum, parseTallyXml, scrubRaw } from '../src/lib/finance/tally';
import { complianceGaps, complianceStatus } from '../src/lib/vendor/contractor';

test('VA % is on total cost; red below min, amber below quoted', () => {
  assert.equal(vaPct(112, 100), 12);
  assert.equal(vaPct(100, 0), null);
  assert.equal(vaPct(null, 100), null);
  assert.equal(vaFlag(7.5, 12, 8), 'RED');
  assert.equal(vaFlag(10, 12, 8), 'AMBER');
  assert.equal(vaFlag(12, 12, 8), 'OK');
  assert.equal(vaFlag(10, null, 8), 'OK');
  assert.equal(vaFlag(null, 12, 8), null);
});

test('earned profit = billed − cost of dispatched qty; projected = PO − (actual + ETC)', () => {
  const cod = costOfDispatched(1_000_000, 100_000, 40_000);
  assert.equal(cod, 400_000);
  assert.equal(earnedProfit(460_000, cod), 60_000);
  assert.equal(costOfDispatched(1_000, 100, 150), 1_000, 'capped at 100 %');
  assert.equal(costOfDispatched(1_000, 0, 10), null);
  assert.equal(earnedProfit(null, 10), null);
  assert.equal(projectedProfit(1_120_000, 600_000, 400_000), 120_000);
  assert.equal(projectedProfit(null, 1, 1), null);
});

test('interest = cost × days blocked × % per 30 days', () => {
  assert.equal(interestFor(300_000, 45, 1), 4_500);
  assert.equal(interestFor(100, -5, 1), 0);
  assert.deepEqual(daysBlocked('2026-10-01', '2026-12-31', '2026-12-01'), { toDate: 61, projected: 91 });
  assert.deepEqual(daysBlocked('2026-10-01', '2026-11-15', '2026-12-01'), { toDate: 45, projected: 45 });
});

test('weighted average rate and purchase heads', () => {
  assert.equal(weightedAvgRate([{ qty: 1000, amount: 50_000 }, { qty: 3000, amount: 162_000 }]), 53);
  assert.equal(weightedAvgRate([{ qty: null, amount: 5 }]), null);
  assert.equal(purchaseHead({ ledgerName: 'Freight Inward' }), 'FREIGHT_IN');
  assert.equal(purchaseHead({ ledgerName: 'Freight Outward' }), 'FREIGHT_OUT');
  assert.equal(purchaseHead({ ledgerName: 'Testing Charges', narration: 'NABL lab' }), 'TESTING');
  assert.equal(purchaseHead({ itemName: 'MS ANGLE 50X50X5' }), 'RM');
  assert.equal(purchaseHead({ itemName: 'Oxygen gas' }), 'CONSUMABLE');
  assert.equal(purchaseHead({ itemName: 'Danger board' }), 'OTHER');
});

test('reference matching needs 5+ characters for containment', () => {
  assert.ok(refMatches('PO No. 4200-8150', '42008150'));
  assert.ok(refMatches('CB/25-26/112', 'CB 25-26 112'));
  assert.ok(!refMatches('12', '112'));
  assert.ok(!refMatches(null, '42008150'));
});

test('contractor rate per kg: latest line per process, band, average across contractors', () => {
  const L = (o: Partial<ContractLine>): ContractLine => ({ partyId: 1, partyName: 'A', process: 'CUTTING', rateBasis: 'KG', rate: 1, effectiveFrom: '2026-01-01', validTo: null, sizeFromMm: null, sizeToMm: null, ...o });
  const lines = [
    L({ process: 'CUTTING', rate: 0.8 }),
    L({ process: 'CUTTING', rate: 0.9, effectiveFrom: '2026-06-01' }),
    L({ process: 'WELDING', rate: 1.5 }),
    L({ partyId: 2, process: 'WELDING', rate: 2.5 }),
    L({ process: 'PUNCHING', rateBasis: 'HOLE', rate: 0.5 }),
    L({ process: 'BENDING', rate: 9, sizeFromMm: 100, sizeToMm: 200 }),
  ];
  const r = contractorRatePerKg(lines, '2026-07-01');
  assert.equal(r.value, 0.9 + 2.0);
  assert.equal(r.notPerKg.length, 1);
  assert.equal(contractorRatePerKg(lines, '2026-07-01', 150).value, 0.9 + 2.0 + 9);
  assert.equal(contractorRatePerKg(lines, '2026-03-01').value, 0.8 + 2.0);
  assert.equal(contractorRatePerKg([], '2026-03-01').value, null);
});

test('roll-ups carry VA % and share of total profit; month trend', () => {
  const rows = [
    { orderId: 1, project: 'RDSS Sasaram', client: 'Laser', revenue: 112, cost: 100, profit: 12 },
    { orderId: 2, project: 'RDSS Sasaram', client: 'Laser', revenue: 220, cost: 200, profit: 20 },
    { orderId: 3, project: 'AIIB Assam', client: 'LCC', revenue: 108, cost: 100, profit: 8 },
  ];
  const p = rollUp(rows, 'project');
  assert.equal(p[0].key, 'RDSS Sasaram');
  assert.equal(p[0].sharePct, 80);
  assert.equal(p[0].vaPct, 10.67);
  assert.equal(rollUp(rows, 'company')[0].profit, 40);
  const t = monthTrend([
    { date: '2026-11-05', kind: 'BILLED', amount: 100 },
    { date: '2026-11-20', kind: 'COST', amount: 70 },
    { date: '2026-10-02', kind: 'COLLECTED', amount: 50 },
  ]);
  assert.deepEqual(t.map((m) => m.month), ['2026-10', '2026-11']);
  assert.equal(t[1].profit, 30);
});

test('ageing buckets, due date fallback and overdue', () => {
  assert.equal(bucketOf(0), '0-30');
  assert.equal(bucketOf(31), '31-60');
  assert.equal(bucketOf(90), '61-90');
  assert.equal(bucketOf(91), '>90');
  assert.equal(dueDateOf({ billDate: '2026-10-01', dueDate: null }), '2026-11-15');
  assert.equal(dueDateOf({ billDate: '2026-10-01', dueDate: null, creditDays: 30 }), '2026-10-31');
  assert.equal(overdueDays('2026-11-15', '2026-12-01'), 16);
  assert.equal(overdueDays('2026-12-15', '2026-12-01'), 0);
  const a = ageing(
    [
      { amount: 100, billDate: '2026-11-20', dueDate: '2026-12-05' },
      { amount: 200, billDate: '2026-08-01', dueDate: '2026-09-15' },
      { amount: 50, billDate: null, dueDate: null },
    ],
    '2026-12-01',
  );
  assert.equal(a.total, 350);
  assert.equal(a.overdue, 200);
  assert.equal(a.dueSoon, 100);
  assert.equal(a.buckets['0-30'], 100);
  assert.equal(a.buckets['>90'], 250);
});

test('payable groups from vendor types, ledger hint otherwise', () => {
  assert.equal(payableGroup(['GALVANISER']), 'GALV_JOBWORK');
  assert.equal(payableGroup(['FAB_CONTRACTOR', 'JOB_WORKER']), 'FAB_CONTRACTORS');
  assert.equal(payableGroup(['RM_SUPPLIER']), 'RM_SUPPLIERS');
  assert.equal(payableGroup([], 'Sundry Creditors', 'Sharma Roadways'), 'TRANSPORTERS');
  assert.equal(payableGroup([], 'Sundry Creditors', 'ABC Traders'), 'OTHERS');
});

test('Tally value parsing', () => {
  assert.equal(parseDate('01-04-2025'), '2025-04-01');
  assert.equal(parseDate('20250401'), '2025-04-01');
  assert.equal(parseDate('1-Apr-2025'), '2025-04-01');
  assert.equal(parseDate(45748), '2025-04-01');
  assert.equal(parseDate('31-02-2025'), null);
  assert.equal(parseNum('1,23,456.50'), 123456.5);
  assert.equal(parseNum('(500)'), -500);
  assert.equal(parseNum('500 Cr'), -500);
  assert.equal(parseNum('500 Dr'), 500);
  assert.equal(parseNum('₹ 1,000'), 1000);
  assert.equal(parseNum('abc'), null);
});

test('Tally row mapping: GUID kept, from 01-04-2025, forbidden data refused, bank fields dropped', () => {
  const ok = mapTallyRow('T01', { GUID: 'g-1', Date: '02-04-2025', 'Voucher No': 'CB/1', 'Party Name': 'LCC', 'Taxable Value': '1,000', 'Bank A/c No': '1234567890' });
  assert.ok(ok.ok);
  if (ok.ok) {
    assert.equal(ok.row.guid, 'g-1');
    assert.equal(ok.row.voucher_date, '2025-04-02');
    assert.equal(ok.row.taxable_value, 1000);
    assert.ok(!('Bank A/c No' in ok.row.raw));
  }
  const old = mapTallyRow('T01', { GUID: 'g-0', Date: '31-03-2025' });
  assert.ok(!old.ok && old.skip);
  const noGuid = mapTallyRow('T05', { Date: '02-04-2025' });
  assert.ok(!noGuid.ok && !noGuid.skip);
  const payroll = mapTallyRow('T05', { GUID: 'x', Date: '02-04-2025', 'Voucher Type': 'Payroll' });
  assert.ok(!payroll.ok);
  assert.ok(!mapTallyRow('T99', { GUID: 'x' }).ok, 'only the listed reports');
  const snap = mapTallyRow('T10', { Party: 'LCC', 'Ref No': 'CB/1', Pending: '5,000 Dr', 'Due On': '15-05-2025' }, { asOnDate: '2026-12-01' });
  assert.ok(snap.ok && snap.row.as_on_date === '2026-12-01' && snap.row.pending_amount === 5000);
  assert.ok(!mapTallyRow('T10', { Party: 'LCC', 'Ref No': 'CB/1', Pending: '1' }).ok, 'snapshot needs the as-on date');
  assert.ok(forbiddenReport('Profit & Loss A/c.xlsx'));
  assert.ok(forbiddenReport('Balance Sheet 2025.xml'));
  assert.ok(forbiddenReport('payroll_nov.csv'));
  assert.ok(!forbiddenReport('Sales Register Nov.xlsx'));
  assert.deepEqual(Object.keys(scrubRaw({ IFSC: 'X', 'Account Number': '1', Party: 'A' })), ['Party']);
});

test('lines of one voucher get line numbers in file order', () => {
  const r = mapTallyRows('T05', [
    { GUID: 'a', Date: '2025-05-01', Item: 'ANGLE', Amount: '10' },
    { GUID: 'a', Date: '2025-05-01', Item: 'CHANNEL', Amount: '20' },
    { GUID: 'b', Date: '2025-05-02', Item: 'FLAT', Amount: '5' },
    { GUID: 'c', Date: '2024-05-02' },
    { Date: '2025-05-02' },
  ]);
  assert.deepEqual(r.rows.map((x) => [x.guid, x.line_no]), [['a', 0], ['a', 1], ['b', 0]]);
  assert.equal(r.skipped, 1);
  assert.equal(r.errors.length, 1);
});

test('CSV and Tally XML parsing', () => {
  const csv = parseCsv('﻿GUID,Date,"Party Name",Amount\n"g1",01-04-2025,"Sinha, Galv",1000\n\n');
  assert.deepEqual(csv, [{ GUID: 'g1', Date: '01-04-2025', 'Party Name': 'Sinha, Galv', Amount: '1000' }]);
  const xml = `<ENVELOPE><TALLYMESSAGE><VOUCHER VCHTYPE="Purchase"><GUID>abc-1</GUID><ALTERID>7</ALTERID><DATE>20250510</DATE><VOUCHERNUMBER>P/1</VOUCHERNUMBER><PARTYLEDGERNAME>Aanchal &amp; Co</PARTYLEDGERNAME>
    <ALLINVENTORYENTRIES.LIST><STOCKITEMNAME>ANGLE 50X50X5</STOCKITEMNAME><BILLEDQTY>1000 kg</BILLEDQTY><AMOUNT>-49800.00</AMOUNT></ALLINVENTORYENTRIES.LIST>
    <ALLINVENTORYENTRIES.LIST><STOCKITEMNAME>FLAT 25X3</STOCKITEMNAME><BILLEDQTY>200 kg</BILLEDQTY><AMOUNT>-10000.00</AMOUNT></ALLINVENTORYENTRIES.LIST></VOUCHER></TALLYMESSAGE></ENVELOPE>`;
  const rows = parseTallyXml(xml);
  assert.equal(rows.length, 2);
  const m = mapTallyRows('T05', rows);
  assert.equal(m.errors.length, 0);
  assert.equal(m.rows[1].guid, 'abc-1');
  assert.equal(m.rows[1].line_no, 1);
  assert.equal(m.rows[0].party_name, 'Aanchal & Co');
  assert.equal(m.rows[0].qty, 1000);
  assert.equal(m.rows[0].alter_id, 7);
  assert.equal(m.rows[0].voucher_type, 'Purchase');
});

test('contractor compliance expiry flags', () => {
  assert.equal(complianceStatus('2026-11-30', '2026-12-01'), 'EXPIRED');
  assert.equal(complianceStatus('2026-12-20', '2026-12-01'), 'EXPIRING');
  assert.equal(complianceStatus('2027-06-01', '2026-12-01'), 'VALID');
  assert.equal(complianceStatus(null, '2026-12-01'), 'NO_DATE');
  assert.deepEqual(complianceGaps([{ docType: 'PF', validTo: '2027-01-01' }, { docType: 'ESI', validTo: '2026-01-01' }, { docType: 'INSURANCE', validTo: '2027-01-01' }], '2026-12-01'), ['Labour licence missing', 'ESI registration / challan expired']);
});

import { reconcileSales } from '../src/lib/finance/reconcile';
test('Tally sales vs app invoices: amount / qty beyond tolerance, missing both ways', () => {
  const s = { qtyTolPct: 1, rateTolPct: 1, poWaitDays: 15, jwWaitDays: 15 };
  const r = reconcileSales(
    [
      { id: 1, orderId: 1, poNumber: 'PO1', invoiceNo: 'CB/165/2026', date: '2026-11-01', amount: 100000, kg: 1000 },
      { id: 2, orderId: 1, poNumber: 'PO1', invoiceNo: 'CB/166/2026', date: '2026-11-02', amount: 50000, kg: 500 },
      { id: 3, orderId: 2, poNumber: 'PO2', invoiceNo: 'CB/170/2026', date: '2026-12-04', amount: 1000, kg: 10 },
    ],
    [
      { id: 'a', voucherNo: 'CB-165-2026', date: '2026-11-01', party: 'X', amount: 100500, kg: 1000 },
      { id: 'b', voucherNo: 'CB/166/2026', date: '2026-11-02', party: 'X', amount: 52000, kg: 500 },
      { id: 'c', voucherNo: 'CB/999/2026', date: '2026-11-05', party: 'Y', amount: 7000, kg: null },
    ],
    s,
    '2026-12-05',
  );
  assert.equal(r.matched, 2);
  assert.deepEqual(r.mismatches.map((m) => m.kind).sort(), ['AMOUNT_DIFF', 'NOT_IN_APP']); // 170 is younger than 15 days
});

test('Tally link table: matched sales give one link per voucher; unmatched none', () => {
  const s = { qtyTolPct: 1, rateTolPct: 1, poWaitDays: 15, jwWaitDays: 15 } as Parameters<typeof reconcileSales>[2];
  const r = reconcileSales(
    [{ id: 7, orderId: 1, poNumber: 'P1', invoiceNo: 'CB/165/2026', date: '2026-11-20', amount: 1000, kg: 100 }, { id: 8, orderId: 1, poNumber: 'P1', invoiceNo: 'CB/170/2026', date: '2026-12-04', amount: 500, kg: 50 }],
    [{ id: '91', voucherNo: 'CB-165-2026', date: '2026-11-20', party: 'X', amount: 1000, kg: 100 }],
    s,
    '2026-12-05',
  );
  assert.equal(r.links.length, 1);
  assert.deepEqual([r.links[0].appTable, r.links[0].appId, r.links[0].tallyId, r.links[0].basis], ['invoices', '7', '91', 'invoice no.']);
});

test('receivable due date: Tally due date = bill date (no credit period set) is not a due date', () => {
  assert.equal(dueDateOf({ billDate: '2026-10-01', dueDate: '2026-10-01' }), '2026-11-15');
  assert.equal(dueDateOf({ billDate: '2026-10-01', dueDate: '2026-10-01', creditDays: 0 }), '2026-11-15');
  assert.equal(dueDateOf({ billDate: '2026-10-01', dueDate: '2026-10-21' }), '2026-10-21');
  assert.equal(dueDateOf({ billDate: '2026-10-01', dueDate: '2026-10-01' }, 0), '2026-10-01', 'payables keep Tally as is');
});
