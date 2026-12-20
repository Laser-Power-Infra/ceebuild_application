import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dispatchIntimation, partyLines, packingListPage, type DeliveryChallanData } from '../src/lib/dispatch/challanHtml';

const di = { diNo: 'HV26Y-020', clientDiNo: '4267/EDC(R)/DDN/UPCL', poNumber: 'NC26Y-00008', poDate: '16-05-2026', projectName: 'UPCL RDSS – Rishikesh (PKG – D)', consignee: 'UPCL Rishikesh – A/c of Laser Power & Infra Limited', deliveryTo: 'Laal Paani store', inspRef: 'UPCL DA 1583 dt 08-12-2026',
  lines: [{ lineNo: 3, description: 'MS EARTHING ROD (20X2500MM)', uom: 'NOS', qty: 1500 }, { lineNo: 6, description: 'STAY SET (1.8 M X 16 MM)', uom: 'SET', qty: 8 }] };
const v = (rods: number, sets: number) => ({ date: '19-12-2026', vehicleNo: 'UK 07CD 2237', challanNo: 'CBFO178', transporter: null, lrNo: null, driverMobile: null, wtKg: 9726.9,
  lines: [{ diLineNo: 3, item: 'Earthing rod', clientQty: rods, clientUom: 'NOS', pieces: rods }, { diLineNo: 6, item: 'Stay set', clientQty: sets, clientUom: 'SET', pieces: sets }] });

test('final intimation once every DI line is dispatched', () => {
  const m = dispatchIntimation(di, [v(1500, 8)]);
  assert.equal(m.final, true);
  assert.match(m.subject, /^Final dispatch intimation – DI HV26Y-020/);
  assert.match(m.body, /full DI quantity stands dispatched/);
  assert.match(m.body, /Challan CBFO178: MS EARTHING ROD \(20X2500MM\) 1,500 NOS \(1500 nos\)/);
});

test('part intimation lists the balance', () => {
  const m = dispatchIntimation(di, [v(1000, 8)]);
  assert.equal(m.final, false);
  assert.match(m.body, /Balance against the DI: MS EARTHING ROD \(20X2500MM\) 500 NOS/);
});

test('packing list follows the party line items, no "bought-out"', () => {
  const d = { company: 'CEEBUILD', companyAddress: 'x', companyEmail: 'y', challanNo: 'CBFO178', date: '19-12-2026', buyer: 'Laser Power & Infra Limited', buyerGstin: null, poNumber: 'NC26Y-00008', poDate: null, project: null, deliveryAddress: null, diNo: 'HV26Y-020', vehicleNo: 'UK 07CD 2237', lrNo: null, invoiceNo: null, ewayBillNo: null, kantaNetKg: null, pieces: null, wtKg: null, remarks: null,
    diLines: di.lines, lines: [{ item: 'Stay set', markNo: 'STAY-SET-11KV', partNo: null, section: null, lengthMm: null, pieces: 8, unitWtKg: 8.71, wtKg: 69.68, clientQty: 8, clientUom: 'SET', diLineNo: 6 }, { item: 'Earthing rod', markNo: 'EW-ROD', partNo: null, section: null, lengthMm: null, pieces: 1500, unitWtKg: 6.39, wtKg: 9585, clientQty: 1500, clientUom: 'NOS', diLineNo: 3 }] } as DeliveryChallanData;
  const rows = partyLines(d);
  assert.deepEqual(rows.map((r) => [r.no, r.description, r.qty]), [[3, 'MS EARTHING ROD (20X2500MM)', 1500], [6, 'STAY SET (1.8 M X 16 MM)', 8]]);
  assert.doesNotMatch(packingListPage(d).toLowerCase(), /bought/);
});

test('KM dispatched against an MTR DI line is converted', async () => {
  const { toUom } = await import('../src/lib/dispatch/challanHtml');
  assert.equal(toUom(0.72, 'KM', 'MTR'), 720);
  assert.equal(toUom(582, 'MTR', 'KM'), 0.582);
  const m = dispatchIntimation({ ...di, lines: [{ lineNo: 1, description: 'GI PIPE 150MM DIA CLASS-B', uom: 'MTR', qty: 1302 }] }, [
    { ...v(0, 0), lines: [{ diLineNo: 1, item: 'GI pipe', clientQty: 0.72, clientUom: 'KM', pieces: 240 }] },
    { ...v(0, 0), lines: [{ diLineNo: 1, item: 'GI pipe', clientQty: 582, clientUom: 'MTR', pieces: 194 }] },
  ]);
  assert.equal(m.final, true);
});

test('dispatch documents PDF: 3 pages (challan, packing list, guarantee)', async () => {
  const { renderDispatchDocsPdf } = await import('../src/lib/dispatch/dispatchDocsPdf');
  const { PDFDocument } = await import('pdf-lib');
  const { readFileSync } = await import('node:fs');
  const d = { company: 'CEEBUILD COMPANY PRIVATE LIMITED', companyAddress: 'Dhulagarh', companyEmail: 'info@ceebuildcompany.com', challanNo: 'CBFO179', date: '19-12-2026', buyer: 'Laser Power & Infra Limited', diConsignee: 'UPCL Rishikesh – A/c of Laser Power & Infra Limited', buyerGstin: null, poNumber: 'NC26Y-00008', poDate: '16-05-2026', project: null, deliveryAddress: 'Laal Paani', diNo: 'HV26Y-020', vehicleNo: 'JH 02BP 9555', lrNo: '23343', transporter: 'Raj Carrier Pvt. Ltd.', invoiceNo: null, ewayBillNo: null, kantaNetKg: null, pieces: null, wtKg: null, remarks: null,
    diLines: [{ lineNo: 1, description: 'GI PIPE 150MM DIA CLASS-B', uom: 'MTR', qty: 1302 }], lines: [{ item: 'GI pipe', markNo: 'GI-PIPE-150', partNo: null, section: 'GI PIPE 150 NB', lengthMm: 3000, pieces: 194, unitWtKg: 56.7, wtKg: 10999.8, clientQty: 582, clientUom: 'MTR', inspQty: 582, diLineNo: 1 }] } as DeliveryChallanData;
  const bytes = await renderDispatchDocsPdf(d, new Uint8Array(readFileSync('public/ceebuild-logo.png')));
  assert.equal((await PDFDocument.load(bytes)).getPageCount(), 3);
});
