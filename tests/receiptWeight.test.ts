import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lotKgShown, receiptNoteText, receiptWtCheck, standardLotKg } from '../src/lib/stores/inward';

// Fix 16 (Puja 06-12-2026): 318 nos ISMC 75x40 × 5940 mm shown as 13.6 kg on the receipt note, should be ≈12.8 MT.
const ISMC75 = 6.8;

test('standard lot weight = length (m) × nos × kg/m', () => {
  assert.equal(standardLotKg(5940, 318, ISMC75), Math.round(5.94 * 318 * 6.8 * 1000) / 1000);
  assert.ok(Math.abs(standardLotKg(5940, 318, ISMC75)! - 12844.656) < 0.01);
  assert.equal(standardLotKg(5940, 318, null), null);
});

test('weight typed in MT is refused and recognised as MT', () => {
  const v = receiptWtCheck({ actualKg: 13.6, lengthMm: 5940, nos: 318, kgPerM: ISMC75, limitPct: 25 });
  assert.equal(v.ok, false);
  assert.equal(v.likelyMt, true);
  assert.match(v.message!, /Looks like MT – enter 13,600 kg/);
});

test('truck total typed on every row (inflated received MT) is refused', () => {
  // two rows of the same truck, the 13,600 kg weighbridge total typed on the 100-nos row as well
  const v = receiptWtCheck({ actualKg: 13600, lengthMm: 5940, nos: 100, kgPerM: ISMC75, limitPct: 25 });
  assert.equal(v.ok, false);
  assert.equal(v.likelyMt, false);
});

test('a real weighbridge weight within the limit is kept', () => {
  const v = receiptWtCheck({ actualKg: 13600, lengthMm: 5940, nos: 318, kgPerM: ISMC75, limitPct: 25 });
  assert.equal(v.ok, true);
  assert.equal(lotKgShown({ wtKg: 13600, lengthMm: 5940, nos: 318, kgPerM: ISMC75, limitPct: 25 }), 13600);
});

test('receipt note shows the standard kg instead of an MT figure', () => {
  const kg = lotKgShown({ wtKg: 13.6, lengthMm: 5940, nos: 318, kgPerM: ISMC75, limitPct: 25 });
  const text = receiptNoteText({ company: 'Co', vendorName: 'V', receiptNo: 'R1', date: '2026-12-04', poRef: null, vehicleNo: null, lines: [{ sectionLabel: 'ISMC 75x40', orderedLengthMm: 5940, indentedNos: 318, receivedNos: 318, measuredLengthMm: 5940, receivedKg: kg }] });
  assert.match(text, /received 318 nos, 12,845 kg/);
});

test('no typed weight or no kg/m: nothing to refuse', () => {
  assert.equal(receiptWtCheck({ actualKg: null, lengthMm: 5940, nos: 318, kgPerM: ISMC75, limitPct: 25 }).ok, true);
  assert.equal(receiptWtCheck({ actualKg: 5, lengthMm: 5940, nos: 318, kgPerM: null, limitPct: 25 }).ok, true);
});
