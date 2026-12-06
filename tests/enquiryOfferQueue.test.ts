import { test } from 'node:test';
import assert from 'node:assert/strict';
import { autoLostPicks } from '../src/lib/enquiry/autoLost';
import { approvedNotSent, daysToAutoClose, differentEnquiryNo, docketDuplicates, keepOpenUntil, toMarkWon, wonNote, type OfferQueueInput } from '../src/lib/enquiry/offerQueue';

const q = (intakeId: number, x: Partial<OfferQueueInput> = {}): OfferQueueInput => ({
  intakeId,
  docketId: 540,
  docketNo: 'CEE-000540',
  party: 'Laser Power & Infra Limited',
  subject: 'GI flat',
  status: 'CREATED',
  outcome: null,
  ordered: false,
  checkStatus: 'APPROVED_AUTO',
  quotationApprovedOn: null,
  sent: false,
  lastSend: null,
  ...x,
});

test('approved – not sent: approved BOM check or quotation, never sent, enquiry open', () => {
  const rows = approvedNotSent([
    q(1, { lastSend: { status: 'WOULD_SEND', reason: 'OFFER_AUTO_SEND is OFF', at: '2026-12-05T10:00:00Z' } }),
    q(2, { docketId: 541, docketNo: 'CEE-000541', checkStatus: 'PENDING_PUJA', quotationApprovedOn: '2026-12-04' }),
    q(3, { docketId: 542, docketNo: 'CEE-000542', sent: true }),
    q(4, { docketId: 543, docketNo: 'CEE-000543', ordered: true }),
    q(5, { docketId: 544, docketNo: 'CEE-000544', outcome: 'LOST' }),
    q(6, { docketId: 545, docketNo: 'CEE-000545', checkStatus: 'PENDING_PUJA' }),
    q(7, { status: 'LINKED' }), // second mail on CEE-000540: one row per docket
  ]);
  assert.deepEqual(rows.map((r) => r.docketNo), ['CEE-000540', 'CEE-000541']);
  assert.equal(rows[0].canSend, true);
  assert.equal(rows[0].intakeId, 1);
  assert.match(rows[0].why, /would send/);
  assert.equal(rows[1].canSend, false);
  assert.match(rows[1].why, /Quotation approved 04-12-2026/);
});

test('one docket = one enquiry: two ENQUIRY mails on one docket are listed, amendments are not', () => {
  const base = { docketNo: 'CEE-000543', enquiryNo: null, subject: null, party: null, mailDate: null };
  const g = docketDuplicates([
    { id: 10, docketId: 543, status: 'LINKED', classification: 'ENQUIRY', ...base },
    { id: 9, docketId: 543, status: 'CREATED', classification: 'ENQUIRY', ...base },
    { id: 11, docketId: 543, status: 'LINKED', classification: 'AMENDMENT', ...base },
    { id: 12, docketId: 600, status: 'CREATED', classification: 'ENQUIRY', ...base },
    { id: 13, docketId: 600, status: 'DUPLICATE', classification: 'ENQUIRY', ...base },
  ]);
  assert.equal(g.length, 1);
  assert.equal(g[0].keep.id, 9);
  assert.deepEqual(g[0].others.map((o) => o.id), [10]);
});

test('a new enquiry with a different enquiry no. does not join the docket', () => {
  assert.equal(differentEnquiryNo('LPIL/ENQ/221', ['LPIL/ENQ/220']), true);
  assert.equal(differentEnquiryNo('lpil enq 220', ['LPIL/ENQ/220']), false);
  assert.equal(differentEnquiryNo(null, ['LPIL/ENQ/220']), false);
  assert.equal(differentEnquiryNo('LPIL/ENQ/221', [null]), false);
});

test('PO booked = enquiry Won: ENQUIRY mails not yet PO', () => {
  const ids = toMarkWon([
    { id: 1, classification: 'ENQUIRY', status: 'CREATED', outcome: null },
    { id: 2, classification: 'ENQUIRY', status: 'LINKED', outcome: 'LOST' },
    { id: 3, classification: 'ENQUIRY', status: 'CREATED', outcome: 'PO' },
    { id: 4, classification: 'AMENDMENT', status: 'LINKED', outcome: null },
    { id: 5, classification: 'ENQUIRY', status: 'DUPLICATE', outcome: null },
  ]);
  assert.deepEqual(ids, [1, 2]);
  assert.match(wonNote('LCC/42008150', '2026-12-06'), /PO received – order LCC\/42008150 booked \(auto\)/);
});

test('Regret? list: overdue = past due; keep open hides it and the auto-close until the date', () => {
  const today = '2026-12-06';
  const rows = [
    { id: 1, status: 'CREATED', outcome: null, ordered: false, dueDate: '2026-11-20', receivedOn: '2026-11-10' },
    { id: 2, status: 'CREATED', outcome: null, ordered: false, dueDate: '2026-12-10', receivedOn: '2026-12-01' },
    { id: 3, status: 'CREATED', outcome: null, ordered: false, dueDate: '2026-10-01', receivedOn: null, keepOpenUntil: keepOpenUntil(today, 30) },
  ];
  assert.deepEqual(autoLostPicks(rows, today, 0).map((p) => p.id), [1]);
  assert.equal(keepOpenUntil(today, 30), '2027-01-05');
  // Keep open ends: listed again (and auto-closed when over the limit).
  assert.deepEqual(autoLostPicks(rows, '2027-01-05', 30).map((p) => p.id), [3, 1]);
  assert.equal(daysToAutoClose(16, 30), 15);
  assert.equal(daysToAutoClose(40, 30), 0);
});
