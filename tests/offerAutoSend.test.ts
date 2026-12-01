import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument } from 'pdf-lib';
import { decideOffer, extractEmails, offerBlockers, offerContentHash, offerDailySummary, partyKey, type OfferDecisionInput, type SummaryRow } from '../src/lib/offer/autoSend';
import { renderOfferPdf } from '../src/lib/offer/offerPdf';

// Offer auto-send (Puja 01-12-2026): gating (global OFF, hold flags, failed checks), blockers, daily summary, PDF.

const ok = (o: Partial<OfferDecisionInput> = {}): OfferDecisionInput => ({
  mode: 'AUTO',
  checkStatus: 'APPROVED_AUTO',
  checkCurrent: true,
  globalOn: true,
  docketHold: null,
  partyHold: null,
  blockers: [],
  to: ['buyer@party.com'],
  mailGuard: null,
  ...o,
});

test('all checks pass, switch ON, no hold: SENT automatically', () => {
  assert.equal(decideOffer(ok()).action, 'SEND');
});

test('global OFFER_AUTO_SEND OFF: generated and logged as "would send", never mailed', () => {
  const d = decideOffer(ok({ globalOn: false }));
  assert.equal(d.action, 'WOULD_SEND');
  assert.match(d.reason, /OFFER_AUTO_SEND is OFF/);
  // Puja's approval does not override the global switch either.
  assert.equal(decideOffer(ok({ globalOn: false, mode: 'PUJA_APPROVED', checkStatus: 'APPROVED_PUJA' })).action, 'WOULD_SEND');
});

test('mail guard (test run / OFFER_MAIL=off / no n8n) never sends', () => {
  assert.equal(decideOffer(ok({ mailGuard: 'test run – mail blocked' })).action, 'WOULD_SEND');
});

test('failed check: held for Puja; her approval sends', () => {
  assert.equal(decideOffer(ok({ checkStatus: 'PENDING_PUJA' })).action, 'HELD');
  assert.equal(decideOffer(ok({ checkStatus: 'SENT_BACK' })).action, 'HELD');
  assert.equal(decideOffer(ok({ mode: 'PUJA_APPROVED', checkStatus: 'APPROVED_PUJA' })).action, 'SEND');
  assert.equal(decideOffer(ok({ mode: 'PUJA_APPROVED', checkStatus: 'PENDING_PUJA' })).action, 'HELD');
  assert.equal(decideOffer(ok({ checkCurrent: false })).action, 'HELD');
});

test('Hold for Puja (docket or party) holds an auto offer; Puja releasing it sends', () => {
  const d = decideOffer(ok({ docketHold: { reason: 'price talk pending' } }));
  assert.equal(d.action, 'HELD');
  assert.match(d.reason, /Hold for Puja \(docket\): price talk pending/);
  assert.equal(decideOffer(ok({ partyHold: { reason: null } })).action, 'HELD');
  assert.equal(decideOffer(ok({ mode: 'PUJA_APPROVED', checkStatus: 'APPROVED_AUTO', partyHold: { reason: null }, docketHold: { reason: null } })).action, 'SEND');
});

test('offer problems and a missing party mail hold the offer', () => {
  assert.equal(decideOffer(ok({ blockers: ['1 line(s) finish not specified'] })).action, 'HELD');
  assert.match(decideOffer(ok({ to: [] })).reason, /No party mail/);
});

test('blockers: manual price, unit mismatch, finish missing, no value', () => {
  const isFinish = (f: string | null | undefined) => f === 'HDG' || f === 'MS_BLACK';
  const good = { itemNameParty: 'Stay set', finish: 'HDG', offer: { same: true, rate: 10, value: 100, mismatch: null } };
  assert.deepEqual(offerBlockers([good], isFinish), []);
  assert.deepEqual(offerBlockers([], isFinish), ['no quoted lines']);
  const b = offerBlockers(
    [
      { ...good, manualPrice: { approvedBy: null } },
      { ...good, offer: { same: false, rate: 10, value: 100, mismatch: null } },
      { ...good, finish: null },
      { ...good, offer: { same: true, rate: null, value: null, mismatch: 'Unit mismatch' } },
      { itemNameParty: 'N&B', separateLine: true, offer: { same: true, rate: 5, value: 50, mismatch: null } },
    ],
    isFinish,
  );
  assert.equal(b.length, 4);
  assert.match(b.join(' | '), /manual price/);
  assert.match(b.join(' | '), /enquiry unit/);
  assert.match(b.join(' | '), /finish not specified/);
  assert.match(b.join(' | '), /without an offer value/);
});

test('party key and mails: Pvt / Ltd variants match; our own domain is never the party', () => {
  assert.equal(partyKey('Laser Power & Infra Pvt. Ltd.'), partyKey('LASER POWER AND INFRA LIMITED'));
  assert.deepEqual(extractEmails('"Buyer" <Buyer@Party.com>, info@ceebuildcompany.com; x@party.com'), ['buyer@party.com', 'x@party.com']);
  assert.equal(offerContentHash({ a: 1, b: [2] }), offerContentHash({ b: [2], a: 1 }));
});

const row = (o: Partial<SummaryRow>): SummaryRow => ({
  id: 1,
  docketId: 402,
  docketNo: 'CEE-000540',
  partyName: 'Laser Power & Infra Limited',
  mode: 'AUTO',
  status: 'SENT',
  reason: null,
  toEmails: 'buyer@party.com',
  offerValue: 123456,
  createdAt: '2026-12-01T05:00:00Z',
  sentAt: '2026-12-01T05:00:10Z',
  runId: 9,
  checks: '9 pass, 0 fail, 3 N/A',
  pdfUrl: '/api/attachments/offers%2Fx.pdf',
  ...o,
});

test('daily summary (switch ON): offers sent automatically, with time, value, PDF and check report', () => {
  const s = offerDailySummary([row({}), row({ id: 2, docketNo: 'CEE-000531', status: 'HELD', reason: 'Hold for Puja (party)', sentAt: null })], '2026-12-01', true, 'https://app');
  assert.match(s.subject, /Offers sent automatically – 01-12-2026 – 1$/);
  assert.match(s.body, /Sent automatically \(1\)/);
  assert.match(s.body, /CEE-000540 · Laser Power & Infra Limited · Rs 1,23,456 · sent \d\d:\d\d.* to buyer@party.com/);
  assert.match(s.body, /Offer PDF: https:\/\/app\/api\/attachments\/offers%2Fx.pdf/);
  assert.match(s.body, /Check report: https:\/\/app\/costing\/docket\/402\/bom-check\/9/);
  assert.match(s.body, /Held for you .*\(1\)\n- CEE-000531 .*Hold for Puja \(party\)/);
  assert.deepEqual(s.counts, { sent: 1, wouldSend: 0, approved: 0, held: 1, failed: 0 });
});

test('daily summary (switch OFF): lists the offers that WOULD have been sent', () => {
  const s = offerDailySummary([row({ status: 'WOULD_SEND', sentAt: null })], '2026-12-01', false, '');
  assert.match(s.subject, /would have been sent \(auto-send OFF\)/);
  assert.match(s.body, /OFFER_AUTO_SEND is OFF: no offer was mailed/);
  assert.match(s.body, /Would have been sent \(1\)\n- CEE-000540 .* would have been sent/);
  const empty = offerDailySummary([], '2026-12-01', false, '');
  assert.match(empty.body, /No offer passed all checks today/);
});

test('server offer PDF: cover page + Annexure-A, many lines paginate', async () => {
  const lines = Array.from({ length: 45 }, (_, i) => ({
    partyItem: `Stay set item ${i + 1} with a long description that wraps over two lines in the party item column`,
    ourItem: 'STAY SET',
    finishText: 'Finish: Hot-dip galvanised',
    hsn: '7308',
    qty: '100',
    uom: 'SET',
    rate: '1,234.50',
    unitOfQtn: 'SET',
    value: 123450,
  }));
  const bytes = await renderOfferPdf({
    docket: { id: 1, docketNo: 'CEE-000540', partyName: 'Laser Power & Infra Limited', address: 'Kolkata', utility: 'APDCL', deliveryLocation: 'Assam', price: 'FOR site', payment: '45 days LC', delivery: '4 weeks', warranty: '18 months', approval: '-', inspection: 'At works' },
    lines,
  });
  const doc = await PDFDocument.load(bytes);
  assert.ok(doc.getPageCount() >= 3, `pages: ${doc.getPageCount()}`);
  assert.match(doc.getTitle() ?? '', /CEE-000540/);
});
