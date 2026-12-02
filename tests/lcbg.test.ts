import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  addWorkingDays,
  assertBgMove,
  assertBillMove,
  bankResponseOverdue,
  bgAlert,
  billAlerts,
  blocking,
  boeDueDate,
  buildChecklist,
  ceebuildName,
  docsAskedByLc,
  gateMessage,
  lcBalance,
  lcDispatchProblems,
  normaliseLcRead,
  presentationDeadline,
  rupeesInWords,
  ruleDiscrepancies,
  sameName,
  shouldBeDue,
  type LcTerms,
} from '../src/lib/accounts/lcbg';
import { withAiCache, sha256 } from '../src/lib/accounts/aiCache';

const LC: LcTerms = {
  lcNo: 'LC/0099/26',
  amount: 7_000_000,
  tolerancePct: 5,
  expiryDate: '2026-12-31',
  lastShipmentDate: '2026-12-15',
  presentationDays: 21,
  usanceDays: 45,
  partialShipment: true,
  beneficiary: 'CEEBUILD COMPANY PRIVATE LIMITED\nKolkata',
  applicant: 'Lanarsy Infra Pvt. Ltd.\nHyderabad',
  documentsRequired: ['Bill of exchange', 'Tax invoice in triplicate', 'Packing list', 'Lorry receipt', 'E-way bill', 'MDCC issued by the purchaser'],
  specialClauses: 'All documents must show the LC number.',
};

test('names: Ceebuild only, exact-name compare ignores Pvt / (P) / Ltd punctuation', () => {
  assert.equal(ceebuildName('Laser Power & Infra Limited'), 'Ceebuild Company (P) Ltd.');
  assert.equal(ceebuildName(null), 'Ceebuild Company (P) Ltd.');
  assert.equal(ceebuildName('Ceebuild Company Private Limited'), 'Ceebuild Company Private Limited');
  assert.ok(sameName('Ceebuild Company (P) Ltd.', 'CEEBUILD COMPANY PRIVATE LIMITED'));
  assert.ok(sameName('Lanarsy Infra Pvt. Ltd.', 'Lanarsy Infra Private Limited'));
  assert.ok(!sameName('Lanarsy Infra Pvt. Ltd.', 'Lanarsy Infrastructure Pvt Ltd'));
});

test('dispatch gate: expired, past last shipment, balance short; OK otherwise', () => {
  assert.deepEqual(lcDispatchProblems(LC, '2026-12-02', 1_000_000), []);
  assert.deepEqual(lcDispatchProblems(LC, '2026-12-16', 0).map((p) => p.code), ['PAST_LAST_SHIPMENT']);
  assert.deepEqual(lcDispatchProblems(LC, '2027-01-02', 0).map((p) => p.code), ['EXPIRED', 'PAST_LAST_SHIPMENT']);
  // amount 70 L + 5 % = 73.5 L; drawn 73.5 L = used up
  assert.equal(lcBalance(LC, 0).max, 7_350_000);
  assert.deepEqual(lcDispatchProblems(LC, '2026-12-02', 7_350_000).map((p) => p.code), ['BALANCE_SHORT']);
  // this dispatch (5 L) more than the 3.5 L left
  assert.deepEqual(lcDispatchProblems(LC, '2026-12-02', 7_000_000, 500_000).map((p) => p.code), ['BALANCE_SHORT']);
  assert.deepEqual(lcDispatchProblems({ lcNo: 'X', amount: null, tolerancePct: null, expiryDate: null, lastShipmentDate: null }, '2026-12-02', 0).map((p) => p.code), ['NO_TERMS']);
  assert.match(gateMessage(lcDispatchProblems(LC, '2027-01-02', 0)), /amendment \/ extension/);
});

test('presentation deadline and BOE due date', () => {
  assert.equal(presentationDeadline('2026-12-01', 21, '2026-12-31'), '2026-12-22');
  assert.equal(presentationDeadline('2026-12-20', 21, '2026-12-31'), '2026-12-31'); // never after expiry
  assert.equal(presentationDeadline('2026-12-01', null, null, 15), '2026-12-16');
  assert.equal(boeDueDate('2026-12-10', 45), '2027-01-24');
  assert.equal(boeDueDate('2026-12-10', null), '2026-12-10');
  assert.equal(boeDueDate(null, 45), null);
});

test('LC bill state machine', () => {
  assert.equal(assertBillMove('DRAFT', 'PENDING_APPROVAL'), null);
  assert.ok(assertBillMove('DRAFT', 'SUBMITTED')); // never to the bank without Puja's approval
  assert.ok(assertBillMove('PENDING_APPROVAL', 'SUBMITTED'));
  assert.equal(assertBillMove('APPROVED', 'SUBMITTED'), null);
  assert.equal(assertBillMove('SUBMITTED', 'SCRUTINY'), null);
  assert.equal(assertBillMove('SCRUTINY', 'DISCREPANCY'), null);
  assert.equal(assertBillMove('DISCREPANCY', 'SCRUTINY'), null); // re-presented
  assert.equal(assertBillMove('ACCEPTED', 'DUE'), null);
  assert.equal(assertBillMove('DUE', 'REALISED'), null);
  assert.equal(assertBillMove('ACCEPTED', 'DISCOUNTED'), null);
  assert.ok(assertBillMove('REALISED', 'DUE'));
  assert.ok(assertBillMove('SUBMITTED', 'REALISED')); // only after acceptance
  assert.ok(shouldBeDue('ACCEPTED', '2026-12-08', '2026-12-02', 7));
  assert.ok(!shouldBeDue('ACCEPTED', '2026-12-20', '2026-12-02', 7));
});

test('bill alerts: presentation, discrepancy, BOE acceptance, maturity', () => {
  const o = { presentationWarnDays: 5, acceptanceDays: 7, maturityWarnDays: 7 };
  assert.deepEqual(billAlerts({ state: 'DRAFT', presentationDeadline: '2026-12-05', submittedOn: null, dueDate: null }, '2026-12-02', o).map((a) => `${a.code}:${a.level}`), ['PRESENTATION:amber']);
  assert.deepEqual(billAlerts({ state: 'DRAFT', presentationDeadline: '2026-12-01', submittedOn: null, dueDate: null }, '2026-12-02', o).map((a) => a.level), ['red']);
  assert.deepEqual(billAlerts({ state: 'DISCREPANCY', presentationDeadline: null, submittedOn: '2026-11-25', dueDate: null }, '2026-12-02', o).map((a) => a.code), ['DISCREPANCY']);
  assert.deepEqual(billAlerts({ state: 'SUBMITTED', presentationDeadline: null, submittedOn: '2026-11-20', dueDate: null }, '2026-12-02', o).map((a) => `${a.code}:${a.level}`), ['BOE_ACCEPTANCE:red']);
  assert.deepEqual(billAlerts({ state: 'ACCEPTED', presentationDeadline: null, submittedOn: '2026-11-20', dueDate: '2026-11-30' }, '2026-12-02', o).map((a) => `${a.code}:${a.level}`), ['MATURITY:red']);
});

test('pack checklist: ITC only if asked, weighbridge only for actual weight, POD if required; missing = red', () => {
  const asked = docsAskedByLc(LC.documentsRequired);
  assert.ok(asked.has('INSPECTION') && asked.has('LR') && asked.has('BOE'));
  assert.ok(!asked.has('ITC') && !asked.has('POD'));
  const list = buildChecklist({ INVOICE: { source: 'Invoice register', ref: 'CB/26/101' }, PACKING_LIST: { source: 'Packing list', ref: 'PL-1' } }, { asked, actualWeightBilling: false, podRequired: false });
  const by = Object.fromEntries(list.map((d) => [d.code, d.status]));
  assert.equal(by.BOE, 'GENERATED');
  assert.equal(by.COVERING, 'GENERATED');
  assert.equal(by.INVOICE, 'AVAILABLE');
  assert.equal(by.LR, 'MISSING');
  assert.equal(by.ITC, 'NOT_NEEDED');
  assert.equal(by.WEIGHBRIDGE, 'NOT_NEEDED');
  assert.equal(by.POD, 'NOT_NEEDED');
  const l2 = buildChecklist({}, { asked: docsAskedByLc(['Inspection and test certificate (ITC)', 'Proof of delivery']), actualWeightBilling: true, podRequired: false });
  const b2 = Object.fromEntries(l2.map((d) => [d.code, d.status]));
  assert.equal(b2.ITC, 'MISSING');
  assert.equal(b2.WEIGHBRIDGE, 'MISSING');
  assert.equal(b2.POD, 'MISSING');
});

test('rule discrepancies: names, amounts, dates, documents (AI not involved)', () => {
  const asked = docsAskedByLc(LC.documentsRequired);
  const allDocs = buildChecklist(
    { INVOICE: { source: 'x', ref: 'I' }, PACKING_LIST: { source: 'x', ref: 'P' }, LR: { source: 'x', ref: 'L', fileKey: 'k' }, EWAY: { source: 'x', ref: 'E' }, INSPECTION: { source: 'x', ref: 'M', fileKey: 'k' } },
    { asked, actualWeightBilling: false, podRequired: false },
    Object.fromEntries(['BOE', 'INVOICE', 'PACKING_LIST', 'LR', 'EWAY', 'INSPECTION', 'COVERING'].map((c) => [c, { lcNoShown: true, signed: true }])),
  );
  const ok = { billAmount: 1_000_000, invoiceAmount: 1_000_000, beneficiaryOnDocs: 'Ceebuild Company (P) Ltd.', applicantOnDocs: 'Lanarsy Infra Private Limited', shipmentDate: '2026-12-01', presentOn: '2026-12-05', otherBillsDrawn: 0, earlierBills: 0 };
  assert.deepEqual(ruleDiscrepancies(LC, ok, allDocs), []);
  const codes = (f: Partial<typeof ok>, docs = allDocs, lc = LC) => ruleDiscrepancies(lc, { ...ok, ...f }, docs).map((d) => d.code);
  assert.deepEqual(codes({ applicantOnDocs: 'Lanarsy Infrastructure' }), ['APPLICANT_NAME']);
  assert.deepEqual(codes({ beneficiaryOnDocs: 'Laser Power & Infra Limited' }), ['BENEFICIARY_NAME']);
  assert.deepEqual(codes({ billAmount: 1_000_000, otherBillsDrawn: 7_000_000 }), ['AMOUNT_OVER_BALANCE']);
  assert.deepEqual(codes({ invoiceAmount: 999_000 }), ['AMOUNT_BOE_INVOICE']);
  assert.deepEqual(codes({ shipmentDate: '2026-12-16', presentOn: '2026-12-20' }), ['LATE_SHIPMENT']);
  assert.deepEqual(codes({ shipmentDate: '2026-11-01', presentOn: '2026-11-30' }), ['LATE_PRESENTATION']);
  assert.deepEqual(codes({ presentOn: '2027-01-02' }), ['LC_EXPIRED', 'LATE_PRESENTATION']);
  assert.deepEqual(codes({ earlierBills: 1 }, allDocs, { ...LC, partialShipment: false }), ['PARTIAL_SHIPMENT']);
  // missing document blocks; unticked LC no. / signature only warns
  const missing = allDocs.map((d) => (d.code === 'LR' ? { ...d, status: 'MISSING' as const } : d));
  assert.deepEqual(blocking(ruleDiscrepancies(LC, ok, missing)).map((d) => d.code), ['DOC_MISSING_LR']);
  const unticked = allDocs.map((d) => (d.code === 'INVOICE' ? { ...d, lcNoShown: false, signed: false } : d));
  const r = ruleDiscrepancies(LC, ok, unticked);
  assert.deepEqual(r.map((d) => `${d.code}:${d.severity}`), ['LC_NO_INVOICE:WARN', 'SIGN_INVOICE:WARN']);
  assert.equal(blocking(r).length, 0);
});

test('BG state machine and 60 / 30 / 15-day alerts', () => {
  assert.equal(assertBgMove('DRAFT', 'PENDING_APPROVAL'), null);
  assert.ok(assertBgMove('DRAFT', 'SENT_TO_BANK')); // Puja first
  assert.equal(assertBgMove('APPROVED', 'SENT_TO_BANK'), null);
  assert.equal(assertBgMove('SENT_TO_BANK', 'ISSUED'), null);
  assert.equal(assertBgMove('SENT_TO_CLIENT', 'RETURNED_TO_BANK'), null);
  assert.equal(assertBgMove('RETURNED_TO_BANK', 'CANCELLED_BY_BANK'), null);
  assert.ok(assertBgMove('ISSUED', 'CANCELLED_BY_BANK'));
  const live = { state: 'SENT_TO_CLIENT', claimExpiryDate: null, releaseDate: null };
  assert.equal(bgAlert({ ...live, expiryDate: '2027-03-31' }, '2026-12-02').level, null); // 119 d
  assert.equal(bgAlert({ ...live, expiryDate: '2027-01-20' }, '2026-12-02').level, 'amber'); // 49 d -> 60-day alert
  assert.match(bgAlert({ ...live, expiryDate: '2027-01-01' }, '2026-12-02').text!, /30-day/);
  assert.equal(bgAlert({ ...live, expiryDate: '2026-12-12' }, '2026-12-02').level, 'red'); // 15-day
  assert.equal(bgAlert({ ...live, expiryDate: '2026-11-30' }, '2026-12-02').level, 'red');
  // claim expiry later than expiry is the date watched
  assert.equal(bgAlert({ ...live, expiryDate: '2026-12-10', claimExpiryDate: '2027-03-10' }, '2026-12-02').level, null);
  assert.ok(bgAlert({ ...live, expiryDate: '2027-06-01', releaseDate: '2026-12-01' }, '2026-12-02').releaseDue);
  assert.equal(bgAlert({ state: 'CANCELLED_BY_BANK', expiryDate: '2026-11-30', claimExpiryDate: null, releaseDate: null }, '2026-12-02').level, null);
});

test('bank response escalation after 2 working days (Sundays off)', () => {
  assert.equal(addWorkingDays('2026-12-04', 2), '2026-12-07'); // Fri + 2 = Mon (Sat, Sun skipped)
  const s = { submittedOn: '2026-12-04', respondedOn: null, escalatedOn: null };
  assert.equal(bankResponseOverdue(s, '2026-12-07', 2), false);
  assert.equal(bankResponseOverdue(s, '2026-12-08', 2), true);
  assert.equal(bankResponseOverdue({ ...s, respondedOn: '2026-12-05' }, '2026-12-10', 2), false);
  assert.equal(bankResponseOverdue({ ...s, escalatedOn: '2026-12-08' }, '2026-12-10', 2), false); // once
});

test('AI read of the LC copy is normalised; cache = one call per file hash', async () => {
  const r = normaliseLcRead({ lcNo: ' LC/1 ', amount: 'Rs 71,85,036', expiryDate: '31/12/2026', lastShipmentDate: '2026-12-15', partialShipment: 'NOT ALLOWED', documentsRequired: ['Invoice', '', 'LR'], tolerancePct: 5 });
  assert.equal(r.lcNo, 'LC/1');
  assert.equal(r.amount, 7185036);
  assert.equal(r.expiryDate, '2026-12-31');
  assert.equal(r.partialShipment, false);
  assert.deepEqual(r.documentsRequired, ['Invoice', 'LR']);
  assert.equal(r.applicant, null);

  const mem = new Map<string, unknown>();
  const store = { get: async (p: string, h: string) => (mem.has(`${p}:${h}`) ? { result: mem.get(`${p}:${h}`), model: 'm' } : null), put: async (p: string, h: string, v: unknown) => void mem.set(`${p}:${h}`, v) };
  let calls = 0;
  const call = async () => ({ data: { lcNo: 'X' } as unknown, model: 'm' });
  const h = sha256(Buffer.from('same pdf bytes'));
  const a = await withAiCache(store, 'LC_READ', h, () => (calls++, call()));
  const b = await withAiCache(store, 'LC_READ', h, () => (calls++, call()));
  assert.equal(calls, 1);
  assert.equal(a.cached, false);
  assert.equal(b.cached, true);
  await assert.rejects(withAiCache(store, 'LC_READ', 'other', async () => { throw new Error('down'); }));
  assert.equal(mem.has('LC_READ:other'), false); // errors never cached
});

test('amount in words (bill of exchange)', () => {
  assert.equal(rupeesInWords(7185036), 'Rupees Seventy One Lakh Eighty Five Thousand Thirty Six Only');
  assert.equal(rupeesInWords(10000000.5), 'Rupees One Crore and Fifty Paise Only');
  assert.equal(rupeesInWords(105), 'Rupees One Hundred Five Only');
});
