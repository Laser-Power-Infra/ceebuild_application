import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isMoveKey, kantaText, movementNet, slipFromRead, splitKg, standardKg, weightCheck, type SlipLite } from '../src/lib/factory/kantaSlip';
import { normaliseRead } from '../src/lib/factory/photoRead';

const slip = (s: Partial<SlipLite>): SlipLite => ({ kind: 'EMPTY', weightKg: null, printedNetKg: null, slipNo: null, vehicleNo: null, confirmed: true, ...s });

test('empty slip takes the tare, loaded slip the gross; one weighing = that weight', () => {
  assert.equal(slipFromRead('EMPTY', normaliseRead({ grossKg: 18450, tareKg: 8200 })).weightKg, 8200);
  assert.equal(slipFromRead('LOADED', normaliseRead({ grossKg: 18450, tareKg: 8200 })).weightKg, 18450);
  assert.equal(slipFromRead('EMPTY', normaliseRead({ grossKg: 8200 })).weightKg, 8200);
  assert.equal(slipFromRead('LOADED', normaliseRead({ tareKg: 18450 })).weightKg, 18450);
  // Both weighings on the slip: its net is the printed net; one weighing: no net.
  assert.equal(slipFromRead('LOADED', normaliseRead({ grossKg: 18450, tareKg: 8200 })).printedNetKg, 10250);
  assert.equal(slipFromRead('LOADED', normaliseRead({ grossKg: 18450 })).printedNetKg, null);
  assert.equal(slipFromRead('LOADED', normaliseRead({ grossKg: 18450, netKg: 10200 })).printedNetKg, 10200);
});

test('movement stays slip pending until both slips are confirmed (either first)', () => {
  assert.equal(movementNet([]).state, 'NONE');
  const onlyLoaded = movementNet([slip({ kind: 'LOADED', weightKg: 18450 })]);
  assert.equal(onlyLoaded.state, 'SLIP_PENDING');
  assert.deepEqual(onlyLoaded.missing, ['empty vehicle slip']);
  assert.equal(onlyLoaded.netKg, null);
  const unconfirmed = movementNet([slip({ kind: 'EMPTY', weightKg: 8200 }), slip({ kind: 'LOADED', weightKg: 18450, confirmed: false })]);
  assert.equal(unconfirmed.state, 'SLIP_PENDING');
  const both = movementNet([slip({ kind: 'LOADED', weightKg: 18450, slipNo: '77' }), slip({ kind: 'EMPTY', weightKg: 8200, slipNo: '76' })]);
  assert.equal(both.state, 'COMPLETE');
  assert.equal(both.netKg, 10250);
  assert.deepEqual(both.slipNos, ['77', '76']);
});

test('printed net differing from loaded − empty is flagged; vehicles compared', () => {
  const m = movementNet([slip({ kind: 'EMPTY', weightKg: 8200, vehicleNo: 'WB 23 A-1234' }), slip({ kind: 'LOADED', weightKg: 18450, printedNetKg: 10150, vehicleNo: 'WB23A1234' })]);
  assert.equal(m.netKg, 10250);
  assert.equal(m.printedDiffKg, 100);
  assert.equal(m.printedDiffers, true);
  assert.equal(m.vehicleDiffers, false);
  const v = movementNet([slip({ kind: 'EMPTY', weightKg: 8200, vehicleNo: 'WB23A1234' }), slip({ kind: 'LOADED', weightKg: 18450, vehicleNo: 'WB23B9999' })]);
  assert.equal(v.vehicleDiffers, true);
  const bad = movementNet([slip({ kind: 'EMPTY', weightKg: 9000 }), slip({ kind: 'LOADED', weightKg: 8000 })]);
  assert.equal(bad.state, 'SLIP_PENDING');
  assert.match(bad.missing.join(), /not above/);
});

test('weight check: slip net vs standard kg against the tolerance', () => {
  const w = weightCheck(1030, 1000, 2);
  assert.equal(w.diffPct, 3);
  assert.equal(w.over, true);
  assert.equal(weightCheck(1015, 1000, 2).over, false);
  assert.equal(weightCheck(null, 1000, 2).diffPct, null);
  assert.equal(weightCheck(1000, null, 2).over, false);
});

test('standard kg and kg split over orders', () => {
  assert.equal(standardKg([{ unitWtKg: 2.5, pieces: 10 }, { unitWtKg: 1.25, pieces: 4 }]), 30);
  assert.equal(standardKg([{ unitWtKg: null, pieces: 10 }]), null);
  assert.deepEqual(splitKg(1000, [300, 100]), [750, 250]);
  assert.deepEqual(splitKg(100, [1, 1, 1]), [33.333, 33.333, 33.334]);
  assert.deepEqual(splitKg(50, [0, 0]), [50, 0]);
});

test('kanta line for packing lists', () => {
  assert.equal(kantaText(null), 'Kanta slip pending');
  const n = movementNet([slip({ kind: 'EMPTY', weightKg: 8200, slipNo: '76' }), slip({ kind: 'LOADED', weightKg: 18450, slipNo: '77' })]);
  assert.match(kantaText(n), /empty 8,200 kg, loaded 18,450 kg, net 10,250 kg, slip 76 \/ 77/);
  assert.match(kantaText(movementNet([slip({ kind: 'LOADED', weightKg: 18450 })])), /net – \(slip pending\)/);
});

test('movement keys', () => {
  assert.equal(isMoveKey('mv:abc123XYZ'), true);
  assert.equal(isMoveKey('vendor:1'), false);
  assert.equal(isMoveKey("mv:abc'; drop"), false);
});
