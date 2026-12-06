import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanEwayNo, ewayStatus, pickEwayDate, pickEwayNo } from '../src/lib/finance/ewayField';
import { mapTallyRow, parseTallyXml } from '../src/lib/finance/tally';
import { SYNC_MAP, mapSyncRows } from '../src/lib/finance/tallySyncMap';

test('e-way no. by any Tally name, also nested in UDF / EWAYBILLDETAILS', () => {
  assert.equal(pickEwayNo({ 'E-Way Bill No': '3412 5566 7788' }), '341255667788');
  assert.equal(pickEwayNo({ EWAYBILLNO: '341255667788' }), '341255667788');
  assert.equal(pickEwayNo({ eWayBillNumber: '341255667788' }), '341255667788');
  assert.equal(pickEwayNo({ 'EWB No.': '341255667788' }), '341255667788');
  assert.equal(pickEwayNo({ UDF: { EWAYBILLNO: '341255667788' } }), '341255667788');
  assert.equal(pickEwayNo({ 'EWAYBILLDETAILS.LIST': [{ BILLNUMBER: '341255667788', BILLDATE: '20260401' }] }), '341255667788');
  assert.equal(pickEwayDate({ 'EWAYBILLDETAILS.LIST': { BILLNUMBER: '341255667788', BILLDATE: '20260401' } }), '20260401');
  assert.equal(pickEwayNo({ eway_json: '{"BillNumber":"341255667788"}' }), '341255667788');
  // A BILLNUMBER outside an e-way block is not an e-way no.
  assert.equal(pickEwayNo({ BILLNUMBER: '12' }), null);
  assert.equal(pickEwayNo({ eway_bill_no: '0' }), null);
  assert.equal(cleanEwayNo('NA'), null);
});

test('sync T18 / importer / XML read the e-way no.', () => {
  const m = SYNC_MAP.find((x) => x.code === 'T18')!;
  const [r] = mapSyncRows(m, [{ guid: 'g', line_no: 0, alter_id: 1, invoice_no: 'CB/1', invoice_date: '2026-04-01', ewaybillnumber: '341255667788', vehicle_no: 'WB11', irn: 'x', is_cancelled: 0 }]);
  const res = mapTallyRow('T18', r);
  assert.ok(res.ok && res.row.eway_bill_no === '341255667788');
  const nested = mapTallyRow('T18', { guid: 'g', voucher_date: '2026-04-01', UDF: { EWAYBILLNO: '111122223333', EWAYBILLDATE: '01-04-2026' } });
  assert.ok(nested.ok && nested.row.eway_bill_no === '111122223333' && nested.row.eway_bill_date === '2026-04-01');
  const xml = '<ENVELOPE><VOUCHER VCHTYPE="Sales"><GUID>g1</GUID><DATE>20260402</DATE><VOUCHERNUMBER>CB/2</VOUCHERNUMBER><EWAYBILLDETAILS.LIST><BILLNUMBER>999988887777</BILLNUMBER><BILLDATE>20260403</BILLDATE></EWAYBILLDETAILS.LIST></VOUCHER></ENVELOPE>';
  const [x] = parseTallyXml(xml);
  assert.equal(x.EWAYBILLNO, '999988887777');
  assert.equal(x.DATE, '20260402');
  const xr = mapTallyRow('T18', x);
  assert.ok(xr.ok && xr.row.eway_bill_no === '999988887777' && xr.row.eway_bill_date === '2026-04-03' && xr.row.voucher_date === '2026-04-02');
});

test('not loaded is kept apart from missing', () => {
  const inv = [{ guid: 'a', voucherNo: '1' }, { guid: 'b', voucherNo: '2' }, { guid: 'c', voucherNo: '3' }];
  // Vehicle / IRN came but no e-way no. anywhere: every invoice NOT_LOADED, none "missing".
  const none = ewayStatus(inv, [{ guid: 'a', voucherNo: '1', ewayNo: null }, { guid: 'b', voucherNo: '2', ewayNo: null }]);
  assert.equal(none.fieldLoaded, false);
  assert.equal(none.missing, 0);
  assert.equal(none.notLoaded, 3);
  // Field loaded: a has it, b loaded empty = MISSING, c no T18 row = NOT_LOADED; voucher no. fallback when guid differs.
  const some = ewayStatus(inv, [{ guid: 'a', voucherNo: '1', ewayNo: '341255667788' }, { guid: 'b', voucherNo: '2', ewayNo: '' }, { guid: 'zz', voucherNo: ' 3', ewayNo: null }]);
  assert.equal(some.fieldLoaded, true);
  assert.equal(some.ok, 1);
  assert.equal(some.missing, 2);
  assert.equal(some.notLoaded, 0);
  assert.equal(some.per.get('a'), 'OK');
});
