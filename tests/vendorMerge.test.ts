import { test } from 'node:test';
import assert from 'node:assert/strict';
import { editDistance, mergeCandidates, nameCore, quoteIdent, vendorGaps } from '../src/lib/vendor/merge';
import { galvContracts, galvOptionSplit, galvVendorAllowed, type GalvContractRow } from '../src/lib/vendor/galvContract';

test('vendor gaps: mobile / WhatsApp / GSTIN', () => {
  assert.deepEqual(vendorGaps({ mobile: null, whatsapp: '', gstNo: null }), ['mobile', 'WhatsApp', 'GSTIN']);
  assert.deepEqual(vendorGaps({ mobile: '9830012345', whatsapp: ' - ', gstNo: '19ARJPS0782R1ZQ' }), ['WhatsApp']);
  assert.deepEqual(vendorGaps({ mobile: '9830012345', whatsapp: '9830012345', gstNo: '19ARJPS0782R1ZQ' }), []);
});

test('merge candidates: ARIHANT ENGG. & GALVANIZING WORKS and ARIHANTH; suggestion keeps the fuller record', () => {
  assert.deepEqual(nameCore('ARIHANT ENGG. & GALVANIZING WORKS'), ['ARIHANT']);
  assert.equal(editDistance('ARIHANT', 'ARIHANTH'), 1);
  const v = [
    { id: 1, vendorCode: 'V-0001', name: 'ARIHANT ENGG. & GALVANIZING WORKS', mobile: '9830000000', whatsapp: null, gstNo: '19AAAAA0000A1Z5' },
    { id: 2, vendorCode: 'V-0007', name: 'ARIHANTH', mobile: null, whatsapp: null, gstNo: null },
    { id: 3, vendorCode: 'V-0003', name: 'SINHA GALVANIZING', mobile: null, whatsapp: null, gstNo: null },
    { id: 4, vendorCode: 'V-0004', name: 'SINGH STEEL', mobile: null, whatsapp: null, gstNo: null },
    { id: 5, vendorCode: 'V-0005', name: 'SHREE GANESH', mobile: null, whatsapp: null, gstNo: null },
    { id: 6, vendorCode: 'V-0006', name: 'SHREE', mobile: null, whatsapp: null, gstNo: null },
  ];
  const c = mergeCandidates(v);
  assert.equal(c.length, 1);
  assert.equal(c[0].keepId, 1);
  assert.match(c[0].why, /one letter/);
  // Same GSTIN = candidate; a dismissed pair is not suggested again.
  const g = [
    { id: 7, vendorCode: 'V-0008', name: 'ABC', mobile: null, whatsapp: null, gstNo: '19ARJPS0782R1ZQ' },
    { id: 8, vendorCode: 'V-0009', name: 'XYZ TRADERS', mobile: null, whatsapp: null, gstNo: '19arjps0782r1zq' },
  ];
  assert.equal(mergeCandidates(g)[0].why, 'same GSTIN 19ARJPS0782R1ZQ');
  assert.equal(mergeCandidates(g, new Set(['7|8'])).length, 0);
});

test('quoteIdent only passes catalogue names', () => {
  assert.equal(quoteIdent('rm_receipts'), '"rm_receipts"');
  assert.equal(quoteIdent('public.galv_challans'), '"public"."galv_challans"');
  assert.throws(() => quoteIdent('x; DROP TABLE y'));
});

test('galvaniser dropdown: only GI master contracts, Admin also other; zinc % from the contract', () => {
  const rows: GalvContractRow[] = [
    { partyId: 10, process: 'GALVANISING', item: 'FLAT', basis: 'IS coating · zinc 12 %', rate: 9.5, effectiveFrom: '2026-04-01', validTo: null },
    { partyId: 10, process: 'GALVANISING', item: 'PIPE', basis: 'IS coating · zinc 12 %', rate: 11, effectiveFrom: '2026-04-01', validTo: null },
    { partyId: 11, process: 'GALVANISING', item: 'FLAT', basis: 'IS coating · zinc 10 %', rate: 9, effectiveFrom: '2026-04-01', validTo: '2026-06-30' },
    { partyId: 12, process: 'CUTTING', item: 'X', basis: null, rate: 2, effectiveFrom: '2026-04-01', validTo: null },
  ];
  const m = galvContracts(rows, '2026-12-06');
  assert.deepEqual([...m.keys()], [10]);
  assert.equal(m.get(10)!.zincPct, 12);
  assert.equal(m.get(10)!.label, 'zinc 12 % · Rs 9.5–11/kg');
  const vendors = [{ id: 10 }, { id: 11 }, { id: 13 }];
  assert.deepEqual(galvOptionSplit(vendors, m, false), { restricted: true, contracted: [{ id: 10 }], others: [] });
  assert.deepEqual(galvOptionSplit(vendors, m, true).others, [{ id: 11 }, { id: 13 }]);
  assert.equal(galvVendorAllowed(11, m, false).ok, false);
  assert.equal(galvVendorAllowed(11, m, true).ok, true);
  // GI master not loaded: nothing restricted.
  const none = galvContracts([], '2026-12-06');
  assert.equal(galvOptionSplit(vendors, none, false).contracted.length, 3);
  assert.equal(galvVendorAllowed(13, none, false).ok, true);
});
