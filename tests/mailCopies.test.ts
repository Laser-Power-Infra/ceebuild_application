import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyCopy, driveLinksIn, matchRecord, type RecordRef } from '../src/lib/registers/mailCopies';

test('classify mail files', () => {
  assert.deepEqual(classifyCopy('Dispatch details – Lanarsy', 'Tax Invoice CB-165.pdf'), { register: 'invoice', docType: 'INVOICE_COPY' });
  assert.deepEqual(classifyCopy('E-way bill for vehicle WB23', 'EWB_1234.pdf'), { register: 'dispatch', docType: 'EWAY_BILL' });
  assert.deepEqual(classifyCopy('ANIL OUT challan', 'scan.jpg'), { register: 'outside', docType: 'CHALLAN_COPY' });
  assert.deepEqual(classifyCopy('Galv challan IN from Sinha', 'DC_in.pdf'), { register: 'galv', docType: 'PARTY_CHALLAN' });
  assert.equal(classifyCopy('Purchase order 42008150', 'PO.pdf'), null);
  assert.equal(classifyCopy('Invoice', 'data.xlsx'), null);
});

test('Drive links in mail text, unique', () => {
  const t = 'Invoice: https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/view?usp=sharing and again https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/view , LR https://drive.google.com/open?id=1ZyXwVuTsRqPoNmLk';
  assert.deepEqual(driveLinksIn(t).map((d) => d.id), ['1AbCdEfGhIjKlMnOp', '1ZyXwVuTsRqPoNmLk']);
});

const recs: RecordRef[] = [
  { register: 'invoice', id: 7, orderId: 1, no: 'CB/165/2026' },
  { register: 'dispatch', id: 3, orderId: 1, no: 'CB/165/2026' },
  { register: 'galv', id: 9, orderId: 2, no: 'GC-0042' },
];

test('match a read copy to its record by invoice / challan no.', () => {
  assert.equal(matchRecord({ invoiceNo: 'CB-165-2026' }, 'invoice', recs).rec?.id, 7);
  assert.equal(matchRecord({ invoiceNo: 'CB 165 2026' }, 'dispatch', recs).rec?.id, 3);
  assert.equal(matchRecord({ challanNo: 'gc0042' }, 'galv', recs).rec?.id, 9);
  assert.match(matchRecord({ invoiceNo: 'CB/999/2026' }, 'invoice', recs).why, /No record/);
  assert.match(matchRecord({}, 'invoice', recs).why, /No invoice/);
});
