import { test } from 'node:test';
import assert from 'node:assert/strict';
import { itemsFromSheet, newItemsOnly, SHEET_EXT } from '../src/lib/enquiry/annexure';

// Made-up annexure in the usual BOQ shape: title rows, header with S.No., a section heading, items, total.
const sheet = [
  ['ANNEXURE - I'],
  ['Schedule of quantities'],
  ['S.No.', 'Description of material', 'Unit', 'Qty', 'Remarks'],
  ['A', '11 KV LINE MATERIAL'],
  [1, 'V cross arm 100x50 channel, HDG', 'Set', '120', ''],
  [2, 'Top clamp 65x8 flat', 'Nos', 240, 'GI'],
  ['', ''],
  [3, 'Earthing strip 25x3', 'Kg', '1,250'],
  ['', 'Total', '', '1610'],
];

test('annexure: header found below title rows, headings and totals skipped', () => {
  const r = itemsFromSheet(sheet);
  assert.equal(r.headerRow, 2);
  assert.deepEqual(r.items.map((i) => [i.description, i.qty, i.unit]), [
    ['V cross arm 100x50 channel, HDG', '120', 'Set'],
    ['Top clamp 65x8 flat', '240', 'Nos'],
    ['Earthing strip 25x3', '1,250', 'Kg'],
  ]);
  assert.equal(r.skipped, 2);
});

test('annexure: no header row = no items (never guessed); size column kept as note', () => {
  assert.deepEqual(itemsFromSheet([['a', 'b'], ['c', 'd']]), { items: [], headerRow: null, skipped: 0 });
  const r = itemsFromSheet([['Item', 'Size', 'Quantity'], ['Stay clamp', '50x6', '10']]);
  assert.deepEqual(r.items, [{ description: 'Stay clamp', qty: '10', unit: null, note: '50x6' }]);
});

test('annexure: only lines not already on the docket, each once', () => {
  const found = [
    { description: 'Top clamp 65x8 flat', qty: '240', unit: 'Nos', note: null },
    { description: 'TOP CLAMP 65X8 FLAT', qty: '240', unit: 'Nos', note: null },
    { description: 'Earthing strip 25x3', qty: '1250', unit: 'Kg', note: null },
  ];
  assert.deepEqual(newItemsOnly(found, [{ description: 'Earthing strip 25x3', qty: '1250.00' }]).map((i) => i.description), ['Top clamp 65x8 flat']);
  assert.ok(SHEET_EXT.test('BOQ.xlsx') && SHEET_EXT.test('a.CSV') && !SHEET_EXT.test('a.pdf'));
});
