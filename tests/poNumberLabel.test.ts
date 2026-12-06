import { test } from 'node:test';
import assert from 'node:assert/strict';
import { poNoKey, stripPoLabel } from '../src/lib/orders/poNumber';
import { poKey } from '../src/lib/po/normalise';

test('"PO NO-" label is dropped when booking', () => {
  assert.equal(stripPoLabel('PO NO-PF25Y-00267'), 'PF25Y-00267');
  assert.equal(stripPoLabel('P.O. No.: LIL/117'), 'LIL/117');
  assert.equal(stripPoLabel('PO Number 42008150'), '42008150');
  assert.equal(stripPoLabel('po no PF25Y-00267'), 'PF25Y-00267');
  assert.equal(stripPoLabel('PO# 4500123'), '4500123');
  assert.equal(stripPoLabel('  PF25Y-00267 '), 'PF25Y-00267');
});

test('a bare PO- prefix and look-alike numbers are kept', () => {
  assert.equal(stripPoLabel('PO-1234'), 'PO-1234');
  assert.equal(stripPoLabel('PONO123'), 'PONO123');
  assert.equal(stripPoLabel('POWER/2026/11'), 'POWER/2026/11');
  assert.equal(stripPoLabel('PO NO-'), 'PO NO-');
});

test('both spellings give the same duplicate key', () => {
  assert.equal(poNoKey('PO NO-PF25Y-00267'), poNoKey('PF25Y-00267'));
  assert.equal(poKey('Laser Power & Infra Limited', 'PO NO-PF25Y-00267'), poKey('Laser Power & Infra Ltd.', 'PF25Y-00267'));
});
