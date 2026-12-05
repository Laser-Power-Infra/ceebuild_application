import { test } from 'node:test';
import assert from 'node:assert/strict';
import { challanKey, challanSerial, classifyIn, classifyOut, legacyAmount, mapChallan, sectionsInText } from '../src/lib/legacy/s6Map';

test('S6: sections named in the description (real OUT rows), family carried, counts / inches dropped', () => {
  assert.deepEqual(sectionsInText('MS CHANNEL 100 X 50 MM'), ['ISMC 100x50']);
  assert.deepEqual(sectionsInText('MS FLAT 45X5 & 50X10, MS CHANNEL 100X50 & 75X40'), ['FLAT 45x5', 'FLAT 50x10', 'ISMC 100x50', 'ISMC 75x40']);
  assert.deepEqual(sectionsInText('MS CHANNEL 100X50,MS ANGLE 50X50X6'), ['ISMC 100x50', 'ISA 50x50x6']);
  assert.deepEqual(sectionsInText('M.S. Round 22mm'), ['ROUND 22']);
  assert.deepEqual(sectionsInText('MS ROUND 22mm, MS PLATE 8mm & 10mm'), ['ROUND 22', 'PLATE 8', 'PLATE 10']);
  assert.deepEqual(sectionsInText('MS FLAT 50×5--1450mm NOS -770'), ['FLAT 50x5']);
  assert.deepEqual(sectionsInText('MS Angle'), ['ISA ?']);
  assert.deepEqual(sectionsInText('GALVANIZED FABRICATED STRUCTURAL MATERIALS'), []);
  assert.deepEqual(sectionsInText('Tie Rod 40"× 16mm, 260-NOS'), ['ROUND 16']);
});

test('S6: challan keys match across spellings; classification by party type and text', () => {
  assert.equal(challanKey('CB/CHALLAN/2025-26/177'), challanKey(' cb / challan / 25-26 / 177 '));
  assert.equal(challanSerial('CB/318/2025-26'), 26);
  assert.equal(challanSerial('CB/CHALLAN/25-26/177'), 177);
  const galv = { types: ['Galvanising'], vendorTypes: [] };
  assert.equal(classifyOut('Sinha Enterprise', 'MS FLAT 65X6', galv).type, 'GI_OUT');
  assert.equal(classifyOut('Laser Power & Infra Pvt. Ltd.', 'GALVANIZED FABRICATED STRUCTURAL MATERIALS', null).type, 'DISPATCH_GI');
  assert.equal(classifyOut('Laser Power & Infra Pvt. Ltd', 'MS TIE ROD 42" 12mm, 2000 NOS', null).type, 'DISPATCH_BLACK');
  assert.equal(classifyOut('A.K. TRADING', 'M S Scrap', null).type, 'SCRAP_SALE');
  assert.equal(classifyOut('Sinha Enterprise', 'Zinc Ingot,QUANTITY-36NOS', galv).type, 'ZINC_ISSUE');
  assert.equal(classifyOut('UNISTAR METALS PVT. LTD', 'MS CHANNEL 100X50', null).type, 'OTHER');
  assert.equal(classifyIn('Sinha Enterprise', 'GI FLAT', galv).type, 'GI_IN');
  assert.equal(classifyIn('Steel Co', 'MS ANGLE 50X50X6', null).type, 'PURCHASE');
  assert.equal(legacyAmount('4,48,748.30'), 448748.3);
  assert.equal(legacyAmount('22,70,591.'), 2270591);
  assert.equal(legacyAmount(''), null);
});

test('S6 ↔ S1: same challan explains the kg (mapped), partly, from text, mixed, unmapped', () => {
  const sec = (k: string | null) => (k ? `S:${k}` : null);
  const s1 = [
    { challanKey: challanKey('CB/CHALLAN/25-26/182'), serial: 182, date: '2025-08-26', markNo: 'CL-1', sectionKey: 'FLAT65X6', kgStd: 3000, kgLegacy: null, lgOrderId: 7 },
    { challanKey: challanKey('CB/CHALLAN/25-26/182'), serial: 182, date: '2025-08-26', markNo: 'CL-2', sectionKey: 'FLAT65X6', kgStd: 2300, kgLegacy: null, lgOrderId: 7 },
  ];
  const a = mapChallan({ challanNo: 'CB/CHALLAN/2025-26/182', date: '2025-08-26', kg: 5330, desc: 'MS FLAT 65X6' }, s1, sec);
  assert.equal(a.status, 'MAPPED_S1');
  assert.deepEqual(a.bySection, { 'S:FLAT65X6': 5300 });
  assert.deepEqual(a.lgOrderIds, [7]);
  const b = mapChallan({ challanNo: 'CB/CHALLAN/25-26/182', date: null, kg: 8000, desc: 'MS FLAT 65X6' }, s1, sec);
  assert.equal(b.status, 'PARTLY_S1');
  assert.equal(b.bySection['FLAT 65x6'], 2700);
  assert.equal(mapChallan({ challanNo: 'X/9', date: null, kg: 100, desc: 'MS CHANNEL 100X50' }, s1, sec).status, 'SECTION_FROM_TEXT');
  const m = mapChallan({ challanNo: 'X/9', date: null, kg: 100, desc: 'MS CHANNEL 100X50, MS ANGLE 50X50X6' }, s1, sec);
  assert.equal(m.status, 'MIXED_TEXT');
  assert.equal(m.bySection['ISMC 100x50'], 50);
  assert.equal(mapChallan({ challanNo: 'X/9', date: null, kg: 100, desc: 'GALVANIZED FABRICATED STRUCTURAL MATERIALS' }, s1, sec).status, 'UNMAPPED');
});
