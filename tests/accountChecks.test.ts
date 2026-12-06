import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cashTriggers, headOf, parsePartyStatement, partyReco, theirsSigned, wrongHeads } from '../src/lib/finance/accountChecks';
import { gapOf, gapTone, pickCol } from '../src/lib/finance/tallyEntries';

test('tally entries: gap source per report, tile tone, summary columns', () => {
  assert.equal(gapOf('tl_sales').kind, 'FLOW');
  assert.equal(gapOf('tl_stock').kind, 'STOCK');
  assert.equal(gapOf('tl_ledger_master').kind, 'NONE');
  assert.equal(gapTone({ tallyOnly: 1, appOnly: 0, differ: 0, waiting: 0, note: null }), 'red');
  assert.equal(gapTone({ tallyOnly: 0, appOnly: 0, differ: 2, waiting: 0, note: null }), 'amber');
  assert.equal(gapTone({ tallyOnly: 0, appOnly: 0, differ: 0, waiting: 0, note: null }), 'green');
  assert.equal(pickCol(['id', 'voucher_total', 'weight_kg'], ['amount', 'voucher_total']), 'voucher_total');
  assert.equal(pickCol(['id'], ['amount']), null);
});

test('wrong heads: capital as expense, steel as expense, consumable as RM', () => {
  assert.equal(headOf('Repairs & Maintenance', 'Indirect Expenses'), 'EXPENSE');
  assert.equal(headOf('Plant & Machinery', 'Fixed Assets'), 'CAPITAL');
  const L = (item: string, ledger: string, group: string, amount: number) => ({ key: item, date: '2026-11-01', voucherNo: 'V1', party: 'X', ledger, group, item, narration: null, amount });
  const r = wrongHeads(
    [
      L('AIR COMPRESSOR 10 HP', 'Repairs & Maintenance', 'Indirect Expenses', 85000),
      L('AIR COMPRESSOR 10 HP', 'Repairs & Maintenance', 'Indirect Expenses', 5000),
      L('MS ANGLE 50X50X6', 'Consumable Stores', 'Indirect Expenses', 40000),
      L('CUTTING WHEEL 14 INCH', 'Purchase Steel', 'Purchase Accounts', 3000),
      L('MS ANGLE 50X50X6', 'Purchase Steel', 'Purchase Accounts', 90000),
    ],
    10000,
  );
  assert.deepEqual(r.map((x) => x.kind).sort(), ['CAPITAL_AS_EXPENSE', 'CONSUMABLE_AS_RM', 'STEEL_AS_EXPENSE']);
});

test('cash triggers: no bill, no Tally entry, advance open, above limit', () => {
  const r = cashTriggers(
    [
      { id: 1, no: 'CB-1', date: '2026-11-01', vendor: 'Local', items: 'gloves', amount: 6000, hasBill: false, status: 'APPROVED' },
      { id: 2, no: 'CB-2', date: '2026-11-01', vendor: 'Local', items: 'disc', amount: 800, hasBill: true, status: 'APPROVED' },
    ],
    [{ id: 1, party: 'Transporter', date: '2026-10-01', amount: 10000, adjusted: 4000, purpose: 'Freight advance' }],
    [{ key: 't1', date: '2026-11-02', party: 'Cash', ledger: 'Cash', voucherNo: 'C9', item: 'disc', amount: 800 }],
    { today: '2026-12-06', waitDays: 7, cashLimitRs: 5000 },
  );
  const kinds = r.map((x) => `${x.kind}:${x.ref ?? x.who}`).sort();
  assert.deepEqual(kinds, ['ADVANCE_NOT_ADJUSTED:Transporter', 'BILL_NOT_RECEIVED:CB-1', 'CASH_ABOVE_LIMIT:CB-1', 'TALLY_ENTRY_PENDING:CB-1']);
});

test('party statement: parse, mirror sign, match by doc no. / amount', () => {
  const { lines, closing } = parsePartyStatement([
    ['Ledger: Ceebuild'],
    ['Date', 'Particulars', 'Vch No.', 'Debit', 'Credit'],
    ['', 'Opening Balance', '', '', '1000'],
    ['05-11-2026', 'Purchase', 'CB/101', '', '1,18,000'],
    ['20-11-2026', 'Payment', 'NEFT55', '50000', ''],
    ['25-11-2026', 'Purchase', 'CB/107', '', '9000'],
    ['', 'Closing Balance', '', '', '78000'],
  ]);
  assert.equal(lines.length, 3);
  assert.equal(closing, 78000);
  assert.equal(theirsSigned(lines[0]), 118000);
  const theirs = lines.map((l, i) => ({ key: `T${i}`, date: l.date!, docNo: l.docNo, text: l.narration ?? '', amount: theirsSigned(l) }));
  const ours = [
    { key: 'S1', date: '2026-11-05', docNo: 'CB/0101', text: 'Sales invoice', amount: 118000 },
    { key: 'R1', date: '2026-11-21', docNo: 'X', text: 'Receipt', amount: -50000 },
    { key: 'S2', date: '2026-11-28', docNo: 'CB/110', text: 'Sales invoice', amount: 20000 },
  ];
  const r = partyReco(ours, theirs, { tolRs: 10, dayWindow: 3 });
  assert.equal(r.matched, 2);
  assert.deepEqual(r.theirsOnly.map((x) => x.docNo), ['CB/107']);
  assert.deepEqual(r.oursOnly.map((x) => x.docNo), ['CB/110']);
});
