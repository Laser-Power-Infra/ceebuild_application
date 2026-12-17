import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boReceivedByLine, boughtOutRow } from '../src/lib/rm/boughtOut';
import { registerExcelRow, registerTotals } from '../src/lib/rm/indentRegister';

const base = { id: 4, orderId: 5, indentId: 9, indentNo: 'IND-5-1', indentKind: 'SUPPLEMENTARY' as const, item: 'Foundation bolt M24', markNo: 'FB-1', qty: 72, unit: 'Nos', kg: 144, receivedQty: 0, vendor: null, poRef: null, deliveryDate: null, closed: false, hold: null };

test('a bought-out line is a row of the indent in nos.; its kg is never in the steel total', () => {
  const r = boughtOutRow(base);
  assert.deepEqual([r.indentNo, r.status, r.qty, r.qtyUnit, r.qtyToBuy, r.marks], ['IND-5-1', 'To buy', 72, 'nos', 72, ['FB-1']]);
  assert.equal(registerTotals([r]).requiredKg, 0);
  assert.equal(registerExcelRow(r)[3], '', 'no length');
});

test('status: PO = ordered, part received stays open, all received, order on hold', () => {
  assert.equal(boughtOutRow({ ...base, poRef: 'CB-PO/1', vendor: 'X' }).status, 'Ordered');
  const part = boughtOutRow({ ...base, receivedQty: 24 });
  assert.deepEqual([part.status, part.qtyToBuy, part.toBuyKg], ['To buy', 48, 96]);
  assert.equal(boughtOutRow({ ...base, receivedQty: 72 }).status, 'Received');
  assert.equal(boughtOutRow({ ...base, hold: 'drawing' }).status, 'Hold');
});

test('hand receipts: same order and one line that fits; two fits = none', () => {
  const l = (id: number, markNo: string, description: string) => ({ id, orderId: 5, markNo, description, spec: 'M24' });
  const got = boReceivedByLine([l(1, 'FB-1', 'Foundation bolt'), l(2, 'BO-2', 'Nut'), l(3, 'BO-3', 'Nut')], [
    { orderId: 5, item: 'foundation BOLT m24', qty: 24 }, { orderId: 5, item: 'FB-1', qty: 10 }, { orderId: 5, item: 'nut', qty: 9 }, { orderId: 6, item: 'FB-1', qty: 7 },
  ]);
  assert.deepEqual([...got], [[1, 34]]);
});
