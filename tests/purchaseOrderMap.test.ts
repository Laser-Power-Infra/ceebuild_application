import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mapPurchases, indentKeyOf, type IndentLine } from '../src/lib/rm/purchaseOrderMap';

const L = (o: Partial<IndentLine>): IndentLine => ({ indentKey: 'CIND1', indentNo: 'CIND1', seq: 1, date: '2025-04-01', section: '100x50', kg: 1000, orderId: 1, lgOrderId: null, poKeys: [], source: 'LEGACY', ...o });

test('indent key normalises spellings', () => {
  assert.equal(indentKeyOf('CIND115/25-26'), 'CIND1152526');
  assert.equal(indentKeyOf('cind 115 / 25-26'), 'CIND1152526');
  assert.equal(indentKeyOf('PO 12'), null);
});

test('PO on the purchase picks that indent, even when an older one is open', () => {
  const r = mapPurchases([{ id: 'p1', date: '2025-05-01', section: '100x50', kg: 500, poKey: 'CBPO1072526', indentKey: null, supplier: 'X' }], [
    L({ indentNo: 'CIND1', seq: 1, orderId: 1 }),
    L({ indentNo: 'CIND2', indentKey: 'CIND2', seq: 2, orderId: 2, poKeys: ['CBPO1072526'] }),
  ]);
  assert.equal(r.length, 1);
  assert.equal(r[0].orderId, 2);
  assert.match(r[0].basis, /Our PO/);
});

test('no PO: oldest open indent first, split across indents, rest stock', () => {
  const r = mapPurchases([{ id: 'p1', date: '2025-05-01', section: '100x50', kg: 2500, poKey: null, indentKey: null, supplier: 'X' }], [
    L({ indentNo: 'CIND1', seq: 1, orderId: 1, kg: 1000 }),
    L({ indentNo: 'CIND2', indentKey: 'CIND2', seq: 2, orderId: 2, kg: 1000 }),
    L({ indentNo: 'CIND3', indentKey: 'CIND3', seq: 3, orderId: 3, kg: 1000, date: '2025-06-01' }),
  ]);
  assert.deepEqual(r.map((x) => [x.orderId, x.kg]), [[1, 1000], [2, 1000], [null, 500]]);
  assert.match(r[0].basis, /Assumed/);
  assert.match(r[2].basis, /stock/);
});

test('later purchases continue where earlier ones stopped; other sections untouched', () => {
  const ind = [L({ indentNo: 'CIND1', seq: 1, orderId: 1, kg: 1000 }), L({ indentNo: 'CIND9', indentKey: 'CIND9', seq: 1, section: '50x6', orderId: 9, kg: 300 })];
  const r = mapPurchases([
    { id: 'p2', date: '2025-05-10', section: '100x50', kg: 600, poKey: null, indentKey: null, supplier: null },
    { id: 'p1', date: '2025-05-01', section: '100x50', kg: 600, poKey: null, indentKey: null, supplier: null },
  ], ind);
  assert.deepEqual(r.map((x) => [x.purchaseId, x.orderId, x.kg]), [['p1', 1, 600], ['p2', 1, 400], ['p2', null, 200]]);
});

import { rmArrivedAfter } from '../src/lib/rm/purchaseOrderMap';
test('RM that came after the pieces went out = no contractor work', () => {
  const p = [{ section: '50x6', date: '2026-06-10', kg: 500 }, { section: '75x40', date: '2026-05-01', kg: 900 }];
  assert.deepEqual(rmArrivedAfter('50x6', '2026-06-01', p), { firstDate: '2026-06-10', kg: 500 });
  assert.equal(rmArrivedAfter('75x40', '2026-06-01', p), null);
  assert.equal(rmArrivedAfter('100x50', '2026-06-01', p), null);
});

test('no size: item type + indent raised around the date with the same open kg wins over an older indent', () => {
  const ang = (s: string) => s.split('x').length === 3;
  const r = mapPurchases([{ id: 'p1', date: '2025-05-10', section: '*ANGLE', kg: 2000, poKey: null, indentKey: null, supplier: 'X' }], [
    L({ indentNo: 'CIND1', indentKey: 'CIND1', seq: 1, date: '2025-03-01', section: '50x50x6', kg: 900, orderId: 1 }),
    L({ indentNo: 'CIND5', indentKey: 'CIND5', seq: 2, date: '2025-05-05', section: '50x50x6', kg: 1200, orderId: 5 }),
    L({ indentNo: 'CIND5', indentKey: 'CIND5', seq: 3, date: '2025-05-05', section: '65x65x6', kg: 800, orderId: 5 }),
  ], { typeMatch: () => ang, qtyTolPct: 1, aroundDays: 15 });
  assert.deepEqual(r.map((x) => [x.orderId, x.section, x.kg]), [[5, '50x50x6', 1200], [5, '65x65x6', 800]]);
  assert.match(r[0].basis, /same open kg/);
});
