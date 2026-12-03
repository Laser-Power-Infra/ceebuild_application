import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { PDFDocument } from 'pdf-lib';
import { approvalMarks, DEFAULT_WORDING, fillTemplate, regretReason, WORDING_KEYS, wordingFrom } from '../src/lib/offer/wording';
import { regretText, renderRegretPdf, REGRET_COMPANY } from '../src/lib/offer/regretPdf';
import { renderOfferPdf } from '../src/lib/offer/offerPdf';

test('subject to approval: chosen, or flagged with no other choice; regret when chosen', () => {
  const m = approvalMarks([
    { itemId: 1, choice: 'SUBJECT_TO_APPROVAL', flagged: false },
    { itemId: 2, choice: null, flagged: true },
    { itemId: 3, choice: 'DRAWING', flagged: true },
    { itemId: 4, choice: 'REGRET', flagged: true },
    { itemId: 5, choice: null, flagged: false },
    { itemId: 6, choice: 'NEW_BOM', flagged: false },
  ]);
  assert.deepEqual([...m.entries()], [
    [1, 'SUBJECT_TO_APPROVAL'],
    [2, 'SUBJECT_TO_APPROVAL'],
    [4, 'REGRET'],
  ]);
});

test('templates fill the utility; a missing utility never prints "by ."', () => {
  assert.equal(fillTemplate(DEFAULT_WORDING.lineClause, { utility: 'KESCo' }), 'Subject to approval of drawing / QAP by KESCo');
  assert.equal(fillTemplate(DEFAULT_WORDING.lineClause, { utility: null }), 'Subject to approval of drawing / QAP by the utility');
  assert.equal(fillTemplate('Thanks for {enquiryRef}.', {}), 'Thanks for.');
});

test('wording from admin_settings, defaults for missing / blank rows', () => {
  const w = wordingFrom({ [WORDING_KEYS.lineClause]: 'Subject to {utility} approval', [WORDING_KEYS.termText]: '  ' });
  assert.equal(w.lineClause, 'Subject to {utility} approval');
  assert.equal(w.termText, DEFAULT_WORDING.termText);
});

test('the migration seeds every wording key', () => {
  const dir = readdirSync('prisma/migrations').find((d) => d.endsWith('_offer_regret_wording'))!;
  const sql = readFileSync(`prisma/migrations/${dir}/migration.sql`, 'utf8');
  for (const k of Object.values(WORDING_KEYS)) assert.ok(sql.includes(`'${k}'`), k);
  assert.match(sql, /ON CONFLICT \(key\) DO NOTHING/);
});

test('regret reason: the recorded note without the user / date stamp; auto notes are not printed', () => {
  assert.equal(regretReason('KESCo needs its own approved drawing – Puja Agarwal 2026-12-03'), 'KESCo needs its own approved drawing');
  assert.equal(regretReason('Auto: our reply regretted it – not in scope'), null);
  assert.equal(regretReason(null), null);
});

test('regret letter text and PDF: one page, Ceebuild Company (P) Ltd. only', async () => {
  const t = regretText({ utility: 'KESCo', enquiryRef: 'No. ENQ/12 dated 01-12-2026', reason: 'no approved drawing for KESCo.', partyName: 'X', wording: DEFAULT_WORDING, date: '03-12-2026' });
  assert.equal(t.subject, 'Regret against your enquiry No. ENQ/12 dated 01-12-2026');
  assert.ok(t.paragraphs[1].endsWith('Reason: no approved drawing for KESCo.'));
  const bytes = await renderRegretPdf({ ref: 'CEE-000600', date: '03-12-2026', partyName: 'Party', address: 'Kolkata', contactName: null, utility: 'KESCo', enquiryRef: 'No. 1', reason: 'x', wording: DEFAULT_WORDING });
  const doc = await PDFDocument.load(bytes);
  assert.equal(doc.getPageCount(), 1);
  assert.equal(doc.getAuthor(), REGRET_COMPANY);
  assert.equal(REGRET_COMPANY, 'Ceebuild Company (P) Ltd.');
});

test('offer PDF renders the approval clause and the extra term', async () => {
  const bytes = await renderOfferPdf({
    docket: { id: 1, docketNo: 'CEE-1', partyName: 'P', address: null, utility: 'KESCo', deliveryLocation: null, price: null, payment: null, delivery: null, warranty: null, approval: null, inspection: null },
    lines: [
      { partyItem: 'A', ourItem: 'A', finishText: null, hsn: '7308', qty: '1', uom: 'SET', rate: '100.00', unitOfQtn: 'SET', value: 100, approvalText: 'Subject to approval of drawing / QAP by KESCo' },
      { partyItem: 'B', ourItem: 'B', finishText: null, hsn: '7308', qty: '1', uom: 'SET', rate: 'REGRET', unitOfQtn: 'SET', value: null, approvalText: 'Regret - not quoted' },
    ],
    extraTerms: [{ label: 'Subject to approval :', text: fillTemplate(DEFAULT_WORDING.termText, { utility: 'KESCo' }) }],
  });
  const doc = await PDFDocument.load(bytes);
  assert.equal(doc.getPageCount(), 2);
});
