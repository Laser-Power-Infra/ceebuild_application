import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readinessRisks, type RiskLotInput } from '../src/lib/cockpit/deliveryRisk';

const cfg = { factoryLeadMinDays: 20, factoryLeadMaxDays: 25 };
const today = '2026-12-03';
const none = () => null;

const lot = (p: Partial<RiskLotInput> & { orderId: number }): RiskLotInput => ({
  key: `o${p.orderId}`,
  order: `PO-${p.orderId}`,
  client: 'X',
  lot: 'Full PO',
  due: null,
  forecast: '2027-01-31',
  steps: [],
  ...p,
});

const rmSteps = (rmEnd: string) => [
  { stage: 'RM', end: rmEnd },
  { stage: 'Production', end: '2027-01-10' },
  { stage: 'Inspection', end: '2027-01-15' },
  { stage: 'Dispatch', end: '2027-01-18' },
];
const fcSteps = (prodEnd: string) => [
  { stage: 'Production', end: prodEnd },
  { stage: 'Inspection', end: '2027-01-15' },
];

test('late on RM basis uses the factory lead max (pessimistic) vs the due date', () => {
  const r = readinessRisks([lot({ orderId: 1, due: '2027-01-01', steps: rmSteps('2026-12-20') })], none, today, cfg);
  assert.equal(r.length, 1);
  assert.equal(r[0].projected, '2027-01-14'); // 20-12 + 25
  assert.equal(r[0].projectedBasis, 'RM');
  assert.equal(r[0].committedBasis, 'DUE');
  assert.equal(r[0].daysLate, 13);
});

test('on time (readiness on / before the committed date) is not listed', () => {
  const r = readinessRisks([lot({ orderId: 2, due: '2027-01-10', steps: fcSteps('2027-01-10') }), lot({ orderId: 3, due: '2027-02-01', steps: fcSteps('2027-01-05') })], none, today, cfg);
  assert.equal(r.length, 0);
});

test('a revised date told to the client replaces the due date as the commitment', () => {
  const l = lot({ orderId: 4, due: '2027-01-01', steps: fcSteps('2027-01-08') });
  assert.equal(readinessRisks([l], none, today, cfg).length, 1);
  assert.equal(readinessRisks([l], () => '2027-01-10', today, cfg).length, 0);
  const late = readinessRisks([l], () => '2027-01-05', today, cfg);
  assert.equal(late[0].committedBasis, 'TOLD');
  assert.equal(late[0].daysLate, 3);
});

test('no due and nothing told = not listed; told date alone is enough', () => {
  const l = lot({ orderId: 5, due: null, steps: fcSteps('2027-01-08') });
  assert.equal(readinessRisks([l], none, today, cfg).length, 0);
  assert.equal(readinessRisks([l], () => '2027-01-01', today, cfg).length, 1);
});

test('no inspection left: falls back to the completion forecast', () => {
  const r = readinessRisks([lot({ orderId: 6, due: '2026-12-20', forecast: '2026-12-25', steps: [{ stage: 'Dispatch', end: '2026-12-25' }] })], none, today, cfg);
  assert.equal(r[0].projectedBasis, 'COMPLETION');
  assert.equal(r[0].daysLate, 5);
});

test('one row per order (worst lot), sorted by days late desc', () => {
  const r = readinessRisks(
    [
      lot({ orderId: 7, due: '2027-01-05', steps: fcSteps('2027-01-08') }),
      lot({ orderId: 7, key: 'di9', lot: 'DI 9', due: '2026-12-30', steps: fcSteps('2027-01-08') }),
      lot({ orderId: 8, due: '2026-12-10', steps: fcSteps('2027-01-08') }),
    ],
    none,
    today,
    cfg,
  );
  assert.deepEqual(r.map((x) => [x.orderId, x.daysLate, x.lateLots, x.lot]), [
    [8, 29, 1, 'Full PO'],
    [7, 9, 2, 'DI 9'],
  ]);
});
