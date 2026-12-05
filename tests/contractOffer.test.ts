import { test } from 'node:test';
import assert from 'node:assert/strict';
import { additionalOpen, adviseClause, adviseLine, adviseTerm, compareTerm, offerDays, termTokens, type OfferTerms } from '../src/lib/orderExec/offerCompare';
import type { ProposedRow } from '../src/lib/orderExec/contractReview';

const offer: OfferTerms = { docketNo: 'CEE-000531', quotedOn: '2026-11-01', price: 'F.O.R. destination', payment: '100% within 45 days of receipt', delivery: '6-8 weeks from PO', warranty: '18 months from supply', approval: null, inspection: 'At our works', deliveryLocation: 'Guwahati' };
const std = (o: Partial<ProposedRow>): ProposedRow => ({ paramKey: 'paymentTerms', label: 'Payment', poValue: null, standardValue: '45 days', decision: 'ACCEPT', aiComment: null, ...o });

test('terms: same / differs / PO silent / not in offer / no offer', () => {
  assert.equal(compareTerm('paymentTerms', '100% within 45 days of receipt of material', offer).match, 'SAME');
  assert.equal(compareTerm('paymentTerms', '90 days from receipt', offer).match, 'DIFFERS');
  assert.equal(compareTerm('creditDays', '45', offer).match, 'SAME');
  assert.equal(compareTerm('priceBasis', 'Ex-works Howrah', offer).match, 'DIFFERS');
  assert.equal(compareTerm('warranty', null, offer).match, 'PO_SILENT');
  assert.equal(compareTerm('ldPenalty', '0.5% per week max 10%', offer).match, 'NOT_IN_OFFER');
  assert.equal(compareTerm('warranty', '18 months', null).match, 'NO_OFFER');
});

test('completion date vs offer delivery period from the PO date', () => {
  assert.equal(offerDays('6-8 weeks from PO'), 56);
  assert.equal(compareTerm('completionDate', '2027-01-30', offer, { poDate: '2026-12-01' }).match, 'SAME');
  assert.equal(compareTerm('completionDate', '2026-12-20', offer, { poDate: '2026-12-01' }).match, 'DIFFERS');
  assert.deepEqual(termTokens('0.5 % per week, max 10 percent, 12 months'), ['0.5 %', '10 %', '12 months']);
});

test('AI recommends: accept same, deviation when outside offer and standard, Puja for additional', () => {
  assert.equal(adviseTerm(std({ poValue: '45 days' }), { offerValue: '45 days', match: 'SAME', note: null }).decision, 'ACCEPT');
  const dev = adviseTerm(std({ poValue: '90 days', decision: 'DEVIATION', aiComment: 'Payment in 90 days; our standard is 45 days.' }), { offerValue: offer.payment, match: 'DIFFERS', note: null });
  assert.equal(dev.decision, 'DEVIATION');
  assert.match(dev.comment ?? '', /As per our offer/);
  const ok = adviseTerm(std({ poValue: '30 days' }), { offerValue: '45 days', match: 'DIFFERS', note: null });
  assert.equal(ok.decision, 'ACCEPT');
  const add = adviseTerm(std({ paramKey: 'ldPenalty', poValue: '1% per week' }), { offerValue: null, match: 'NOT_IN_OFFER', note: null });
  assert.ok(add.additional);
  assert.equal(add.action, 'PUJA');
  assert.ok(adviseClause().additional);
});

test('PO lines: not in offer = additional, rate below offer = deviation, equal = accept', () => {
  const l = { lineNo: 1, description: 'GI channel 75x40', qty: 10, unit: 'MT', unitRate: 80000, quotedItemId: 5 };
  const it = { itemId: 5, name: 'GI channel', qty: '10', uom: 'MT', price: '80', uomOfQtn: 'KG' };
  assert.equal(adviseLine({ ...l, quotedItemId: null }, null, true).additional, true);
  assert.equal(adviseLine(l, it, true).decision, 'ACCEPT');
  assert.equal(adviseLine({ ...l, unitRate: 76000 }, it, true).decision, 'DEVIATION');
  assert.equal(adviseLine(l, null, false).match, 'NO_OFFER');
});

test('Puja must decide additional points before approval', () => {
  assert.match(additionalOpen([{ label: 'PO condition 1', decision: null, additional: true }]) ?? '', /PO condition 1/);
  assert.equal(additionalOpen([{ label: 'PO condition 1', decision: 'ACCEPT', additional: true }, { label: 'Payment', decision: null, additional: false }]), null);
});
