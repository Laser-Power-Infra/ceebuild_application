// Part drawings validated on Puja's behalf after the rule check (Puja 18-12-2026).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pujaAutoCheck } from '../src/lib/drawingValidation/pujaAuto';

const ok = { hasDrawing: true, openRequest: false, approvedNo: 'EPC-PD-2023-HT-025', bomSection: 'L50X50X6', bomLengthMm: 1737, approvedSection: null, approvedLengthMm: null, approvedHoles: 8, data: { section: 'ISA 50x50x6', lengthMm: 1737, holes: Array.from({ length: 8 }, (_, i) => ({ diaMm: 18, positionMm: i * 100 })), bends: null }, toConfirm: false };

test('all pass = validate', () => assert.deepEqual(pujaAutoCheck(ok), []));
test('holes not captured = held', () => assert.match(pujaAutoCheck({ ...ok, data: { ...ok.data, holes: null } }).join(), /holes not captured/));
test('length / section / hole count / mapping / request / to confirm = held', () => {
  assert.match(pujaAutoCheck({ ...ok, bomLengthMm: 1740 }).join(), /length/);
  assert.match(pujaAutoCheck({ ...ok, bomSection: 'L65X65X6' }).join(), /section/);
  assert.match(pujaAutoCheck({ ...ok, approvedHoles: 6 }).join(), /hole/);
  assert.match(pujaAutoCheck({ ...ok, approvedNo: null }).join(), /approved drawing/);
  assert.match(pujaAutoCheck({ ...ok, openRequest: true }).join(), /change request/);
  assert.match(pujaAutoCheck({ ...ok, toConfirm: true }).join(), /to confirm/);
  assert.deepEqual(pujaAutoCheck({ ...ok, hasDrawing: false }), ['no part drawing yet']);
});
