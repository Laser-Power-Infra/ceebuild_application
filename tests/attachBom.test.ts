import { test } from 'node:test';
import assert from 'node:assert/strict';
import { attachBomLines, attachmentKeys, attachmentName } from '../src/lib/costing/attachBom';

test('attachments + AI answer -> BOM group per enquiry line', () => {
  assert.deepEqual(attachmentKeys('["a_b_x.pdf","c_d_y.pdf"]'), ['a_b_x.pdf', 'c_d_y.pdf']);
  assert.equal(attachmentName('46f3_mxd0_GA_drawing.pdf'), 'GA_drawing.pdf');
  const fab = attachBomLines({ itemId: 1, kind: 'FAB', rows: [{ section: 'ISMC 200x75x6.2', lengthMm: 900, qty: 1 }] }, '108', 'Cross arm');
  assert.equal(fab.group?.sets, 108);
  assert.equal(fab.group?.lines[0].category, 'STRUCTURE');
  const nb = attachBomLines({ itemId: 2, kind: 'NUTS_BOLTS', rows: [{ section: 'M16x65', totalKg: 219 }] }, '350', 'N&B');
  assert.equal(nb.group?.sets, 1);
  assert.equal(nb.group?.lines[0].unitWtKg, 219);
  const bo = attachBomLines({ itemId: 3, kind: 'BOUGHT_OUT', rows: [{ description: 'Stay set', qty: 4 }] }, '18', 'Stay');
  assert.equal(bo.group?.lines[0].qtyPerSet, 4);
  assert.equal(attachBomLines({ itemId: 4, kind: 'NONE' }, '1', 'x').group, null);
});

test('steel part lines are found in the library, with the count per unit', async () => {
  const { fabPartOf } = await import('../src/lib/costing/attachBom');
  assert.deepEqual(fabPartOf('Stay clamps for Stay Set   (4 stay per pole)'), { phrase: 'stay clamp', perUnit: 4 });
  assert.equal(fabPartOf('Supply of 120kN Tension Insulators'), null);
  assert.equal(fabPartOf('Stay Cleat for Pole')?.phrase, 'cleat');
});

test('a plate given only as thickness is flagged', async () => {
  const { attachBomLines } = await import('../src/lib/costing/attachBom');
  assert.match(attachBomLines({ itemId: 1, kind: 'FAB', rows: [{ section: 'PL 16', qty: 1 }] }, '100', 'Yoke plate').note, /Plate size missing/);
});
