import { test } from 'node:test';
import assert from 'node:assert/strict';
import { invoiceRefsIn, isAdvance, matchReceipt, matchReceipts, type RcptInvoice, type RcptReceipt } from '../src/lib/finance/receiptMatch';
import { sameParty } from '../src/lib/stores/tallyIncoming';

const inv = (key: string, no: string, date: string, total: number, orderIds: number[], party = 'Laser Power & Infra Limited'): RcptInvoice => ({ key, no, date, party, total, orderIds, appInvoiceId: null });
const rc = (x: Partial<RcptReceipt>): RcptReceipt => ({ id: '1', party: 'Laser Power & Infra Limited', date: '2026-11-30', billRef: null, orderRef: null, amount: 0, tds: 0, mode: 'Agst Ref', narration: null, ...x });
const refs: Record<string, number[]> = { LCC42008150: [7], DUP: [7, 8] };
const ctx = {
  partyOk: (a: string | null, b: string | null) => sameParty(a, b),
  ordersOfRef: (r: string) => refs[r.replace(/[^A-Z0-9]/gi, '').toUpperCase()] ?? [],
  isSalesParty: (p: string | null) => /laser|upcl/i.test(p ?? ''),
  amountTolRs: 1,
  windowDays: 180,
  used: new Set<string>(),
};
const invoices = [
  inv('T:a', 'CB/145/26-27', '2026-10-01', 118000, [7]),
  inv('T:b', 'CB/146/26-27', '2026-10-05', 59000, [8]),
  inv('T:c', 'CB/147/26-27', '2026-10-06', 59000, [9]),
  inv('T:d', 'CB/150/26-27', '2026-10-10', 25000, []),
  inv('T:e', 'CB/151/26-27', '2026-10-11', 40000, [3], 'UPCL'),
];

test('receipt refs: bill-wise ref and invoice nos. in the narration', () => {
  assert.deepEqual(invoiceRefsIn('CB/145/26-27', 'Recd against Inv No. 146 and bill no CB/147/26-27'), ['CB/145/26-27', '146', 'CB/147/26-27']);
  assert.deepEqual(invoiceRefsIn('On Account', null), []);
  assert.ok(isAdvance('Advance', null) && isAdvance(null, 'advance against PO') && !isAdvance('Agst Ref', 'part payment'));
});

test('rule 1: invoice ref -> the invoice order (number part with the same party)', () => {
  const m = matchReceipt(rc({ billRef: '145', amount: 100000 }), invoices, ctx);
  assert.equal(m.state, 'LINK');
  assert.equal(m.rule, 'BILL_REF');
  assert.equal(m.orderId, 7);
  assert.equal(m.invoiceKey, 'T:a');
  // two invoices of two orders = unclear
  const u = matchReceipt(rc({ narration: 'inv 146, inv 147', amount: 118000 }), invoices, ctx);
  assert.equal(u.state, 'UNCLEAR');
  assert.equal(u.candidates.length, 2);
  // invoice found but not on the sales map yet
  const n = matchReceipt(rc({ billRef: 'CB/150/26-27', amount: 1 }), invoices, ctx);
  assert.equal(n.state, 'NONE');
  assert.match(n.why, /sales map/);
});

test('rule 2 / 3: order ref, advance', () => {
  assert.equal(matchReceipt(rc({ orderRef: 'LCC 42008150', amount: 5 }), invoices, ctx).orderId, 7);
  const a = matchReceipt(rc({ orderRef: 'LCC 42008150', mode: 'Advance', amount: 5 }), invoices, ctx);
  assert.equal(a.rule, 'ADVANCE_REF');
  assert.equal(a.advance, true);
  assert.equal(matchReceipt(rc({ orderRef: 'DUP', amount: 5 }), invoices, ctx).state, 'UNCLEAR');
  assert.equal(matchReceipt(rc({ mode: 'On Account', amount: 5 }), invoices, ctx).state, 'ON_ACCOUNT');
});

test('rule 4: party + amount = one open invoice (TDS allowed); two = unclear; paid ones not offered again', () => {
  const m = matchReceipt(rc({ amount: 117000, tds: 1000 }), invoices, ctx);
  assert.equal(m.state, 'LINK');
  assert.equal(m.rule, 'PARTY_AMOUNT');
  assert.equal(m.orderId, 7);
  assert.equal(matchReceipt(rc({ amount: 59000 }), invoices, ctx).state, 'UNCLEAR');
  // other party's invoice never matched; receipt before the invoice never matched
  assert.equal(matchReceipt(rc({ amount: 40000 }), invoices, ctx).state, 'NONE');
  assert.equal(matchReceipt(rc({ amount: 118000, date: '2026-09-01' }), invoices, ctx).state, 'NONE');
  const all = matchReceipts([rc({ id: '1', amount: 118000 }), rc({ id: '2', amount: 118000, date: '2026-12-01' })], invoices, ctx);
  assert.equal(all.get('1')!.state, 'LINK');
  assert.equal(all.get('2')!.state, 'NONE', 'invoice already paid by receipt 1');
});

test('rule 5: a party without sales is not a customer receipt', () => {
  assert.equal(matchReceipt(rc({ party: 'HDFC Bank', amount: 5000 }), invoices, ctx).state, 'OTHER');
});
