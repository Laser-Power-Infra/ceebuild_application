import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allocateLots, checkManualShares, pendingReasonOf, sameShares, type AllocDemand, type AllocLot } from '../src/lib/rm/lotAllocate';

const lot = (p: Partial<AllocLot>): AllocLot => ({ lotId: 1, sectionKey: 'ISA75X75X6', lengthMm: 6000, bars: 10, kgPerBar: 40, indentLineId: 11, indentOrderId: 2, receiptOrderId: 2, ...p });
const dem = (p: Partial<AllocDemand>): AllocDemand => ({ orderId: 5, sectionKey: 'ISA75X75X6', openKg: 0, minPieceMm: 1000, rank: 2, due: null, ...p });
const sum = (xs: { bars: number }[]) => xs.reduce((a, s) => a + s.bars, 0);

test('indent line order first, up to the line open bars; rest by priority then free', () => {
  const out = allocateLots([lot({ bars: 10 })], [dem({ orderId: 5, openKg: 80, rank: 3 }), dem({ orderId: 6, openKg: 40, rank: 1 })], { lineOpenBars: { 11: 4 }, knownOrders: new Set([2, 5, 6]) });
  const by = (o: number | null) => out.find((s) => s.orderId === o);
  assert.equal(by(2)?.bars, 4);
  assert.equal(by(2)?.basis, 'INDENT');
  assert.equal(by(2)?.indentLineId, 11);
  assert.equal(by(6)?.bars, 1); // High first
  assert.equal(by(5)?.bars, 2); // then Low: 80 kg = 2 bars
  assert.equal(by(null)?.bars, 3);
  assert.equal(by(null)?.basis, 'FREE');
  assert.equal(sum(out), 10);
  assert.equal(by(5)?.kg, 80);
});

test('line open bars are shared across lots of the same line', () => {
  const out = allocateLots([lot({ lotId: 1, bars: 3, lengthMm: 6000 }), lot({ lotId: 2, bars: 3, lengthMm: 5500 })], [], { lineOpenBars: { 11: 4 }, knownOrders: new Set() });
  assert.equal(out.filter((s) => s.orderId === 2).reduce((a, s) => a + s.bars, 0), 4);
  assert.equal(out.filter((s) => s.orderId === null).reduce((a, s) => a + s.bars, 0), 2);
  // longer lot first: lot 1 gets 3, lot 2 gets 1
  assert.equal(out.find((s) => s.lotId === 1 && s.orderId === 2)?.bars, 3);
  assert.equal(out.find((s) => s.lotId === 2 && s.orderId === 2)?.bars, 1);
});

test('same priority: earlier due date first; indent kg reduces that order demand', () => {
  const out = allocateLots(
    [lot({ bars: 5, indentLineId: 11, indentOrderId: 5 })],
    [dem({ orderId: 5, openKg: 200 }), dem({ orderId: 7, openKg: 40, due: '2026-12-20' }), dem({ orderId: 8, openKg: 40, due: '2026-12-10' })],
    { lineOpenBars: { 11: 2 }, knownOrders: new Set([5, 7, 8]) },
  );
  assert.deepEqual(
    out.map((s) => [s.orderId, s.bars, s.basis]),
    [
      [5, 2, 'INDENT'],
      [8, 1, 'PRIORITY'],
      [7, 1, 'PRIORITY'],
      [5, 1, 'PRIORITY'],
    ],
  );
  const out2 = allocateLots(
    [lot({ bars: 5, indentLineId: 11, indentOrderId: 5 })],
    [dem({ orderId: 5, openKg: 80 }), dem({ orderId: 7, openKg: 40, due: '2026-12-20' }), dem({ orderId: 8, openKg: 40, due: '2026-12-10' })],
    { lineOpenBars: { 11: 2 }, knownOrders: new Set([5, 7, 8]) },
  );
  assert.deepEqual(
    out2.map((s) => [s.orderId, s.bars, s.basis]),
    [
      [5, 2, 'INDENT'],
      [8, 1, 'PRIORITY'],
      [7, 1, 'PRIORITY'],
      [null, 1, 'FREE'],
    ],
  );
});

test('a bar shorter than the order shortest open piece does not serve it', () => {
  const out = allocateLots([lot({ lengthMm: 4000, bars: 2, indentLineId: null, indentOrderId: null, receiptOrderId: 9 })], [dem({ orderId: 5, openKg: 400, minPieceMm: 4500 })], { lineOpenBars: {}, knownOrders: new Set([9, 5]) });
  assert.deepEqual(out.map((s) => [s.orderId, s.bars]), [[null, 2]]);
});

test('no indent line: receipt order keeps the lot when its demand is unknown (draft BOM), else up to its demand', () => {
  const a = allocateLots([lot({ indentLineId: null, indentOrderId: null, receiptOrderId: 9, bars: 4 })], [dem({ orderId: 5, openKg: 400 })], { lineOpenBars: {}, knownOrders: new Set([5]) });
  assert.deepEqual(a.map((s) => [s.orderId, s.bars, s.basis]), [[9, 4, 'INDENT']]);
  const b = allocateLots([lot({ indentLineId: null, indentOrderId: null, receiptOrderId: 9, bars: 4 })], [dem({ orderId: 9, openKg: 60 }), dem({ orderId: 5, openKg: 400 })], { lineOpenBars: {}, knownOrders: new Set([5, 9]) });
  assert.deepEqual(b.map((s) => [s.orderId, s.bars, s.basis]), [[9, 2, 'INDENT'], [5, 2, 'PRIORITY']]);
});

test('no kg per bar: no priority step, rest free', () => {
  const out = allocateLots([lot({ kgPerBar: 0, bars: 3 })], [dem({ openKg: 500 })], { lineOpenBars: { 11: 1 }, knownOrders: new Set([2, 5]) });
  assert.deepEqual(out.map((s) => [s.orderId, s.bars]), [[2, 1], [null, 2]]);
});

test('manual shares check and same-shares compare', () => {
  assert.equal(checkManualShares(10, [{ orderId: 1, bars: 6 }, { orderId: null, bars: 4 }]), null);
  assert.match(checkManualShares(10, [{ orderId: 1, bars: 6 }]) ?? '', /add up to 6/);
  assert.match(checkManualShares(10, [{ orderId: 1, bars: 6 }, { orderId: 1, bars: 4 }]) ?? '', /One row per order/);
  assert.match(checkManualShares(1, [{ orderId: 1, bars: 1.5 }]) ?? '', /whole/);
  assert.equal(sameShares([{ orderId: 1, bars: 2, basis: 'INDENT' }, { orderId: null, bars: 1, basis: 'FREE' }], [{ orderId: null, bars: 1, basis: 'FREE' }, { orderId: 1, bars: 2, basis: 'INDENT' }]), true);
  assert.equal(sameShares([{ orderId: 1, bars: 2, basis: 'INDENT' }], [{ orderId: 1, bars: 2, basis: 'PRIORITY' }]), false);
});

test('pending reason labels', () => {
  assert.equal(pendingReasonOf('The BOM is still a draft. Clear its flags …'), 'Pending – BOM draft (validate BOM)');
  assert.equal(pendingReasonOf('This order has no BOM yet. Upload the client BOM first.'), 'Pending – no BOM (upload BOM)');
  assert.equal(pendingReasonOf('No kg/m for ISMC 75'), 'Pending – section kg/m missing');
});
