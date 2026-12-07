import { test } from 'node:test';
import assert from 'node:assert/strict';
import { comingByStage } from '../src/lib/satya/stageNext';

const stageOf = (op: string) => ({ PUNCHING: 'HOLING', BENDING: 'BENDING', NUMBERING: 'MARKING' } as Record<string, string>)[op] ?? null;

test('Puja 07-12-2026: pieces on cards still to reach a stage, and the stage they wait for', () => {
  // 10 pcs of 2 kg: cut 4, punched 1 -> holing: 3 ready (not coming), 6 coming after cropping; marking: 10 coming after punching.
  const m = comingByStage([{ route: ['CROPPING', 'PUNCHING', 'NUMBERING'], planned: 10, made: { CROPPING: 4, PUNCHING: 1 }, unitWtKg: 2 }], stageOf);
  assert.deepEqual(m.get('HOLING'), { kg: 12, pcs: 6, waitingFor: ['Cropping'] });
  assert.deepEqual(m.get('MARKING'), { kg: 18, pcs: 9, waitingFor: ['Punching'] });
  // Nothing cut yet: every later stage is coming, cutting itself never.
  const n = comingByStage([{ route: ['CROPPING', 'BENDING'], planned: 5, made: {}, unitWtKg: 1 }], stageOf);
  assert.equal(n.get('BENDING')?.kg, 5);
  assert.equal(n.size, 1);
  // All done: nothing coming.
  assert.equal(comingByStage([{ route: ['CROPPING', 'BENDING'], planned: 5, made: { CROPPING: 5, BENDING: 5 }, unitWtKg: 1 }], stageOf).size, 0);
});
