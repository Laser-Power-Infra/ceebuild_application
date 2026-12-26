import { test } from 'node:test';
import assert from 'node:assert/strict';
import { indentOrder, noteRefs, pickBomMark, pickPurchase } from '../src/lib/stores/stockOrigin';

const wo = (id: number) => `WO-${id}`;

test('rule 299: own notes and reserved indents name the order', () => {
  assert.equal(indentOrder('IND-12-STOCK'), 12);
  assert.equal(indentOrder('CIND0001'), null);
  assert.deepEqual(noteRefs('Remnant of job J-0042'), { jobNo: 'J-0042' });
  assert.equal(noteRefs('Offcut of Card PC-1 / WO-29 B1').orderId, 29);
  assert.equal(noteRefs('Assigned from stock row #77').parentRow, 77);
  assert.equal(noteRefs('From stock allocation #5 (store #81) for B1').parentRow, 81);
});

test('rule 299: purchase – one order = From purchase, several = latest Assumed, later purchases ignored', () => {
  const one = pickPurchase([{ orderId: 5, date: '2026-10-01', ref: 'RM receipt R1' }], '2026-12-01', wo)!;
  assert.equal(one.basis, 'PURCHASE');
  assert.equal(one.orderId, 5);
  const many = pickPurchase(
    [
      { orderId: 5, date: '2026-10-01', ref: 'a' },
      { orderId: 9, date: '2026-11-15', ref: 'b' },
      { orderId: 11, date: '2026-12-20', ref: 'after – ignored' },
    ],
    '2026-12-01',
    wo,
  )!;
  assert.equal(many.basis, 'PURCHASE_ASSUMED');
  assert.equal(many.orderId, 9);
  assert.match(many.how, /1 other order/);
  assert.equal(pickPurchase([{ orderId: 5, date: '2026-12-20', ref: 'x' }], '2026-12-01', wo), null);
});

test('rule 299: BOM mark decides only when one live order has it', () => {
  assert.equal(pickBomMark('B1', [{ orderId: 3 }, { orderId: 3 }], wo)?.orderId, 3);
  assert.equal(pickBomMark('B1', [{ orderId: 3 }, { orderId: 4 }], wo), null);
  assert.equal(pickBomMark(null, [{ orderId: 3 }], wo), null);
});

test('no purchase mapped: the indent of the section says which order', async () => {
  const { pickIndent } = await import('@/lib/stores/stockOrigin');
  const wo = (id: number) => `WO-${id}`;
  assert.equal(pickIndent([{ orderId: 9, date: '2026-10-01', ref: 'indent IND-9-P' }], '2026-12-01', wo)?.basis, 'PURCHASE');
  assert.equal(pickIndent([{ orderId: 9, date: '2026-10-01', ref: 'a' }, { orderId: 4, date: '2026-11-01', ref: 'b' }], '2026-12-01', wo)?.orderId, 4);
  assert.equal(pickIndent([{ orderId: 9, date: '2026-12-10', ref: 'a' }], '2026-12-01', wo), null);
});
