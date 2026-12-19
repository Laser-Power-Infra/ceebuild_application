import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CHANNELS, channelFeatures, channelSheetFits, hingePinFeatures, hingePinFits, pipeSupportSlots } from '../src/lib/drawingmap/baseChnlHinge1912';

test('DP-6 (3200): slots as on the client drawing', () => {
  const p = pipeSupportSlots(714, 3200);
  assert.deepEqual(p.longSlots, [714, 986, 2214, 2486]);
  assert.deepEqual(p.shortSlots, [1040, 1272, 1336, 1568, 1632, 1864, 1928, 2160]);
  assert.equal(2214 - 986, 1228); // 1228 span on the drawing
});

test('DP-4 (2200): same chain, 214 ends', () => {
  const p = pipeSupportSlots(214, 2200);
  assert.deepEqual(p.longSlots, [214, 486, 1714, 1986]);
  assert.equal(p.shortSlots.length, 8);
  assert.throws(() => pipeSupportSlots(214, 3200));
});

test('channel features and sheet check', () => {
  const f = channelFeatures(CHANNELS[0]);
  assert.equal(f.length, 2);
  assert.equal(f[0].count, 4);
  assert.equal(f[1].count, 8);
  assert.equal(f[0].offsetMm, 62.5);
  assert.equal(channelSheetFits(CHANNELS[0], { section: 'ISMC 125x65', lengthMm: 3200 }).ok, true);
  assert.equal(channelSheetFits(CHANNELS[0], { section: 'ISMC 125x65', lengthMm: 3070 }).ok, false);
  assert.equal(channelSheetFits(CHANNELS[1], { section: 'ISMC100X50', lengthMm: 2200 }).ok, true);
});

test('hinge pin L-pin, for approval', () => {
  const f = hingePinFeatures('1-FHP-1');
  assert.deepEqual(f.map((x) => x.kind), ['BEND', 'HOLE']);
  assert.deepEqual(f[1].positionsMm, [158]);
  assert.ok(f.every((x) => x.toConfirm));
  assert.equal(hingePinFits({ section: 'RD 16', lengthMm: 168 }).ok, true);
  assert.equal(hingePinFits({ section: 'RB16', lengthMm: 168 }).ok, true);
  assert.equal(hingePinFits({ section: 'RB160', lengthMm: 168 }).ok, false);
  assert.equal(hingePinFits({ section: 'FLAT 50X6', lengthMm: 168 }).ok, false);
});
