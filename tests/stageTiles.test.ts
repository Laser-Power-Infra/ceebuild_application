import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stageTiles } from '../src/lib/orders/stageTiles';

const base = {
  today: '2026-12-05', poDate: '2026-11-01', due: '2026-12-20', orderedKg: 10000, rmRequiredKg: 10500, rmReceivedKg: 10500, rmTakenAsAvailable: false,
  cutKg: 6000, galvRequired: true, galvKg: 2000, inspRequired: false, inspKg: 0, dispatchedKg: 0,
  first: { RM: '2026-11-10', Production: '2026-11-15', Galvanizing: '2026-11-28' }, last: { RM: '2026-11-12', Production: '2026-12-04', Galvanizing: '2026-12-03' },
  steps: [ { stage: 'Production' as const, days: 2, end: '2026-12-07', note: '4.0 MT at 2000 kg/day' }, { stage: 'Galvanizing' as const, days: 7, end: '2026-12-14', note: '7 d' }, { stage: 'Dispatch' as const, days: 1, end: '2026-12-15', note: '1 d' } ],
  forecast: '2026-12-15',
};

test('% complete, days taken / left and expected end per head', () => {
  const { tiles, delivery } = stageTiles(base);
  const by = Object.fromEntries(tiles.map((t) => [t.stage, t]));
  assert.equal(by.RM.pct, 100);
  assert.equal(by.RM.state, 'DONE');
  assert.equal(by.RM.daysTaken, 2);
  assert.equal(by.Production.pct, 60);
  assert.equal(by.Production.daysLeft, 2);
  assert.equal(by.Production.expectedEnd, '2026-12-07');
  assert.equal(by.Production.daysTaken, 20);
  assert.equal(by.Galvanizing.pct, 20);
  assert.equal(by.Inspection.state, 'NA');
  assert.equal(by.Dispatch.state, 'NOT_STARTED');
  assert.deepEqual([delivery.expected, delivery.slipDays, delivery.tone, delivery.pct, delivery.daysSincePo, delivery.totalDays], ['2026-12-15', -5, 'green', 0, 34, 44]);
});

test('a stage ending after the due date is late; forecast after due is red', () => {
  const { tiles, delivery } = stageTiles({ ...base, due: '2026-12-10' });
  assert.ok(tiles.find((t) => t.stage === 'Galvanizing')!.late);
  assert.equal(delivery.tone, 'red');
  assert.equal(delivery.slipDays, 5);
});
