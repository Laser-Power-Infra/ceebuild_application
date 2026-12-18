import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isSlipKind, loadStages, movementNet } from '../src/lib/factory/kantaSlip';

// HP11C4511, 18-12-2026 (UPCL): empty 11,590 → flats 12,160 → pipes 34,480.
const s = (kind: 'EMPTY' | 'PART1' | 'LOADED', w: number, slipNo: string, label: string | null = null) => ({ kind, weightKg: w, printedNetKg: null, slipNo, vehicleNo: 'HP11C4511', confirmed: true, label });

test('truck weighed in two load groups: net per group and total', () => {
  const slips = [s('LOADED', 34480, '017930'), s('EMPTY', 11590, '017929'), s('PART1', 12160, '017929', 'Flats')];
  const n = movementNet(slips);
  assert.equal(n.state, 'COMPLETE');
  assert.equal(n.netKg, 22890);
  assert.deepEqual(n.stages.map((g) => [g.kind, g.netKg, g.label]), [['PART1', 570, 'Flats'], ['LOADED', 22320, null]]);
});

test('no empty slip = no groups; plain empty + loaded = one group', () => {
  assert.deepEqual(loadStages([s('PART1', 12160, 'x')]), []);
  assert.equal(movementNet([s('EMPTY', 11590, 'a'), s('LOADED', 12160, 'b')]).stages.length, 1);
  assert.ok(isSlipKind('PART2') && !isSlipKind('PART9') && !isSlipKind('X'));
});
