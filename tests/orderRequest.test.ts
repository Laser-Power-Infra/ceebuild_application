import { test } from 'node:test';
import assert from 'node:assert/strict';
import { orderRequestMatch, type OpenOrderRef } from '../src/lib/enquiry/orderRequest';

const orders: OpenOrderRef[] = [
  { id: 5, poNumber: '42008150', client: 'LCC Engineering Pvt Ltd', project: 'CHELLIGADA', docketNo: 'CEE-000523' },
  { id: 2, poNumber: 'LIL/SBPDCL/RDSS/GI Fabrication Material/2026-27/112', client: 'LANARSY INFRA LIMITED', project: null, docketNo: 'CEE-000532' },
];

test('LCC "four items, urgent" on the Chelligada project = request on order 42008150, no new docket', () => {
  const r = orderRequestMatch({ party: 'LCC Engineering Pvt. Ltd.', project: 'Chelligada Irrigation Project', enquiryNo: '7100', subject: 'Requirement of Embedded Materials for Civil Foundation Work :: for Galvanized', text: 'Urgent requirement', items: [{ qty: null }, { qty: null }, { qty: null }, { qty: null }] }, orders);
  assert.equal(r?.order.id, 5);
});

test('PO number in the mail links it; a new enquiry with quantities from another party does not', () => {
  assert.equal(orderRequestMatch({ party: 'Lanarsy Infra Ltd', project: null, enquiryNo: null, subject: 'Balance items against PO .../2026-27/112', text: 'LIL/SBPDCL/RDSS/GI Fabrication Material/2026-27/112', items: [{ qty: 10 }] }, orders)?.order.id, 2);
  assert.equal(orderRequestMatch({ party: 'NKC Projects', project: 'Gaya', enquiryNo: 'RFQ 123', subject: 'RFQ for stay sets', text: '', items: [{ qty: 500 }] }, orders), null);
});

test('same party, new project, quantities given = a real new enquiry (docket)', () => {
  assert.equal(orderRequestMatch({ party: 'LCC Engineering', project: 'Rengali Lift Irrigation', enquiryNo: null, subject: 'Enquiry for GI structures – Rengali', text: '', items: [{ qty: 120 }, { qty: 40 }] }, orders), null);
});
