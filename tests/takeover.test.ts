import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isRmItem, kgOfQty, parseReadyList } from '@/lib/finance/takeover';

test('ready-stock list: header found, rows to lots, total and bad rows skipped', () => {
  const { lots, skipped } = parseReadyList([
    ['CEEBUILD – ready stock at takeover'],
    ['Mark No.', 'Section', 'Length (mm)', 'Pcs', 'Weight (kg)', 'PO No'],
    ['sc-1', 'ISA 50x50x5', '1,200', '40', '181.2', 'LPIL/123'],
    ['BR-2', 'Flat 75x6', '', '', '95', ''],
    ['', 'ISA 65x65x6', '', '', '12', ''],
    ['CL-3', 'ISA 65x65x6', '', '5', '', ''],
    ['TOTAL', '', '', '', '288.2', ''],
  ]);
  assert.deepEqual(lots[0], { markNo: 'SC-1', sectionLabel: 'ISA 50x50x5', lengthMm: 1200, pcs: 40, kg: 181.2, orderRef: 'LPIL/123', remarks: null });
  assert.equal(lots.length, 2);
  assert.equal(lots[1].pcs, null);
  assert.deepEqual(skipped, ['Row 5: no mark', 'Row 6 (CL-3): kg missing']);
  assert.throws(() => parseReadyList([['a', 'b'], ['1', '2']]), /Header row not found/);
});

test('kg of a Tally qty and steel items', () => {
  assert.equal(kgOfQty(2.5, 'MT'), 2500);
  assert.equal(kgOfQty(120, 'Kgs'), 120);
  assert.equal(kgOfQty(10, 'Nos'), null);
  assert.equal(kgOfQty(null, 'KG'), null);
  assert.equal(isRmItem('MS Angle 50 x 50 x 6 mm'), true);
  assert.equal(isRmItem('Cutting wheel 14 inch'), false);
});
