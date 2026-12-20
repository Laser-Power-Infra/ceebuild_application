import { test } from 'node:test';
import assert from 'node:assert/strict';
import { materialInfo, materialLine } from '../src/lib/planning/materialSource';

test('new bar card names supplier, receipt and the yard', () => {
  const m = materialInfo(6000, 'reserved new bar', [{ kind: 'OFFCUT', lengthMm: 6000, qty: 2, location: 'Rack 3', reservedIndentNo: null }], [
    { supplier: 'Aanchal', receiptNo: 'RCV-9', receiptDate: '2026-12-18', heatNo: 'H77', nos: 40, lengthMm: 6020 },
  ], 30);
  assert.equal(m.material, 'New bar');
  assert.match(m.receivedFrom, /Aanchal · RCV-9 18-12-2026 · heat H77 · 40 bar/);
  assert.match(m.location, /RM yard/);
  assert.doesNotMatch(m.location, /Rack 3/);
});

test('old stock card shows the store location', () => {
  const m = materialInfo(2400, 'old stock', [{ kind: 'STOCK', lengthMm: 2400, qty: 5, location: 'Bay 2', reservedIndentNo: 'IND-4' }], [], 0);
  assert.equal(m.material, 'Old stock');
  assert.equal(m.location, 'Bay 2');
  assert.match(m.receivedFrom, /store stock 5 pc\(s\) \(reserved IND-4\)/);
  assert.match(materialLine(m), /^Material: Old stock \| Location: Bay 2/);
});

test('nothing found shows dashes, never a guess', () => {
  const m = materialInfo(6000, null, [], [], 0);
  assert.equal(m.location, '–');
  assert.equal(m.receivedFrom, '–');
});

test('lot location typed at inward is shown', () => {
  const m = materialInfo(6000, 'reserved new bar', [], [{ supplier: 'Aanchal', receiptNo: 'R1', receiptDate: '2026-12-20', heatNo: null, nos: 10, lengthMm: 6000, location: 'Yard 2 / Rack B' }], 0);
  assert.equal(m.location, 'Yard 2 / Rack B');
});
