import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareReadings, type PartFeatures, type SheetReading } from '../src/lib/drawingValidation/doubleCheck';

const arm906: PartFeatures = {
  itemHint: '4-GUARDING CROSS ARM (75x40)',
  section: 'ISMC 75x40',
  cutLength: 2210,
  holes: [
    ...[30, 80, 2130, 2180].map((pos) => ({ pos, kind: 'hole' as const, dia: 18 })),
    ...[966, 1105, 1244].map((pos) => ({ pos, kind: 'slot' as const, dia: 18 })),
  ],
};
const read = (p: Partial<SheetReading>): SheetReading => ({ found: true, itemLabel: null, section: null, length: 2210, holePositions: [], slotPositions: [], holeDia: 18, bent: null, notes: null, ...p });

test('double check: both readers agree = PASS (either end of the member)', () => {
  const a = read({ holePositions: [30, 80, 2130, 2180], slotPositions: [966, 1105, 1244] });
  const b = read({ holePositions: [2180, 2130, 80, 30], slotPositions: [1244, 1105, 966] });
  assert.equal(compareReadings(arm906, a, b, 2).result, 'PASS');
});

test('double check: one reader sees only 2 slots = FAIL with the difference', () => {
  const a = read({ holePositions: [30, 80, 2130, 2180], slotPositions: [966, 1105, 1244] });
  const b = read({ holePositions: [30, 80, 2130, 2180], slotPositions: [966, 1244] });
  const r = compareReadings(arm906, a, b, 2);
  assert.equal(r.result, 'FAIL');
  assert.equal(r.diffs[0].reader, 'B');
  assert.match(r.diffs[0].what, /slot/);
});

test('double check: a missing reader is never a pass', () => {
  const a = read({ holePositions: [30, 80, 2130, 2180], slotPositions: [966, 1105, 1244] });
  assert.equal(compareReadings(arm906, a, null, 2).result, 'NO_READ');
});

test('double check: bent clamp sizes within tolerance', () => {
  const r17: PartFeatures = { itemHint: '17: CLAMP FOR BELTING ANGLE-B', section: 'FL 50x8', cutLength: 572, bent: { foot: 60, rise: 135, top: 166, holeCc: 242, holeDia: 18 } };
  const ok = read({ bent: { foot: 60, rise: 135, top: 166, holeCc: 242 } });
  assert.equal(compareReadings(r17, ok, ok, 2).result, 'PASS');
  const off = read({ bent: { foot: null, rise: 135, top: 167, holeCc: 248 } });
  const r = compareReadings(r17, ok, off, 2);
  assert.equal(r.result, 'FAIL');
  assert.deepEqual(r.diffs.map((d) => d.what), ['hole c/c after bending']);
});

test('tie-break: A / B differ, Fable agrees = PASS; Fable differs = pending', async () => {
  const { tieBreak } = await import('../src/lib/drawingValidation/doubleCheck');
  const good = read({ holePositions: [30, 80, 2130, 2180], slotPositions: [966, 1105, 1244] });
  const bad = read({ holePositions: [30, 80, 2130, 2180], slotPositions: [966, 1244] });
  const first = compareReadings(arm906, good, bad, 2);
  assert.equal(tieBreak(arm906, first, good, 2).result, 'PASS');
  const r = tieBreak(arm906, first, bad, 2);
  assert.equal(r.result, 'FAIL');
  assert.ok(r.diffs.some((d) => d.reader === 'C'));
  assert.equal(tieBreak(arm906, first, null, 2).result, 'FAIL');
});
