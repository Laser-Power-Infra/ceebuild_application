import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildDraftInvoice, matchPoLine, rateInUnit } from '../src/lib/accounts/draftInvoice';
import { gateDate, gateKg } from '../src/lib/accounts/gateInward';

const po = [
  { description: 'GI Channel 100x50 cross arm', hsn: '7308', unit: 'MT', unitRate: 90000 },
  { description: 'GI Flat clamp 50x6', hsn: '7308', unit: 'NOS', unitRate: 45 },
];

test('DI line takes HSN + rate of its PO line; MT rate converted to kg; other units left to fill', () => {
  assert.equal(matchPoLine('Channel 100x50 cross arm GI', po)?.hsn, '7308');
  assert.equal(rateInUnit(90000, 'MT', 'KG'), 90);
  assert.equal(rateInUnit(45, 'NOS', 'KG'), null);
  const inv = buildDraftInvoice(
    [
      { description: 'GI Channel 100x50 cross arm', uom: 'KG', qty: 1000 },
      { description: 'GI Flat clamp 50x6', uom: 'KG', qty: 10 },
    ],
    po,
    { gstPct: 18, sellerGstin: '19AABCC2884Q1ZZ', buyerGstin: '19AAACL1234A1Z5' },
  );
  assert.equal(inv.lines[0].amount, 90000);
  assert.equal(inv.lines[1].amount, null);
  assert.equal(inv.missingRates, 1);
  assert.equal(inv.cgst, 8100);
  assert.equal(inv.igst, 0);
  const inter = buildDraftInvoice([{ description: 'x', uom: 'MT', qty: 1 }], [po[0]], { gstPct: 18, sellerGstin: '19AABCC2884Q1ZZ', buyerGstin: '09AAACL1234A1Z5' });
  assert.equal(inter.igst, 16200);
  assert.equal(inter.total, 106200);
});

test('gate sheet dates and kg', () => {
  assert.equal(gateDate('15-Apr-24'), '2024-04-15');
  assert.equal(gateDate('15/04/2024'), '2024-04-15');
  assert.equal(gateDate('4/15/2024 10:12:00'), '2024-04-15');
  assert.equal(gateKg('MTS', 2.5), 2500);
  assert.equal(gateKg('NOS', 10), null);
});

test('weight <-> set units convert by the recorded kg per set (backward calculation)', () => {
  assert.equal(rateInUnit(25500, 'SET', 'KG', 300), 85);
  assert.equal(rateInUnit(85, 'KG', 'SET', 300), 25500);
  assert.equal(rateInUnit(25500, 'SET', 'KG', null), null);
});
