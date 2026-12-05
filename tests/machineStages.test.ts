import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupByStage, moveStage, stageHeader } from '../src/lib/factory/machineStages';

const stages = [
  { id: 1, name: 'Cutting', hiName: 'कटिंग', sortOrder: 1 },
  { id: 3, name: 'Punching', hiName: null, sortOrder: 3 },
  { id: 2, name: 'Notching', hiName: null, sortOrder: 2 },
];
const m = (id: number, code: string, stageId: number | null, operation = 'PUNCHING') => ({ id, code, operation, sortOrder: id, stageId });
const machines = [m(1, 'PP4', 3), m(2, 'UP-1', 1, 'CROPPING'), m(3, 'BULL', 2, 'NOTCHING'), m(4, 'PP5', 3), m(5, 'X9', null, 'OTHER')];
const st = (x: { code: string }) => (x.code === 'PP4' ? 'run' : x.code === 'PP5' ? 'down' : 'idle') as 'run' | 'idle' | 'down';

test('machines grouped in the master order, unassigned last, counts per state', () => {
  const g = groupByStage(machines, stages, st);
  assert.deepEqual(g.map((x) => x.name), ['Cutting', 'Notching', 'Punching', 'Not assigned']);
  const p = g[2];
  assert.equal(p.machines.length, 2);
  assert.equal(stageHeader(p), 'Punching (2) – 1 running, 1 down');
  assert.equal(stageHeader(g[0]), 'Cutting (1) – all idle');
});

test('no stage master yet: grouped by machine operation', () => {
  const g = groupByStage(machines, null, st);
  assert.deepEqual(g.map((x) => x.name), ['Punching', 'Cropping', 'Notching', 'Other']);
});

test('reorder moves one stage and renumbers 1..n', () => {
  assert.deepEqual(moveStage(stages, 3, -1), [[1, 1], [3, 2], [2, 3]]);
  assert.deepEqual(moveStage(stages, 1, -1), [[1, 1], [2, 2], [3, 3]]);
});
