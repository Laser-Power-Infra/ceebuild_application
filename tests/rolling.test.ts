import { test } from 'node:test';
import assert from 'node:assert/strict';
import { datesProblem, dueThisWeek, earliestStart, rollingDates, rollingFlag, rowForLine, weekOf } from '../src/lib/rm/rolling';

// Rolling, delivery & unloading plan (Puja 08-12-2026).

test('arrival = rolling + supplier transit days, else the setting; dispatch = rolling + dispatch days', () => {
  assert.deepEqual(rollingDates('2026-12-09', { supplierTransitDays: null, transitDays: 2, dispatchDays: 1 }), { dispatch: '2026-12-10', arrival: '2026-12-11', unloading: '2026-12-11', transitDays: 2 });
  assert.equal(rollingDates('2026-12-10', { supplierTransitDays: 3, transitDays: 2, dispatchDays: 1 }).arrival, '2026-12-13');
  assert.equal(rollingDates('2026-12-31', { supplierTransitDays: 0, transitDays: 2, dispatchDays: 1 }).arrival, '2026-12-31');
});

test('typed dates are checked against each other', () => {
  assert.equal(datesProblem({ rolling: '2026-12-09', dispatch: '2026-12-10', arrival: '2026-12-11', unloading: '2026-12-11' }), null);
  assert.match(String(datesProblem({ rolling: '2026-12-09', arrival: '2026-12-08' })), /Arrival cannot be before rolling/);
  assert.match(String(datesProblem({ rolling: '2026-12-09', dispatch: '2026-12-12', arrival: '2026-12-11' })), /before dispatch/);
  assert.match(String(datesProblem({ rolling: '2026-12-09', arrival: '2026-12-11', unloading: '2026-12-10' })), /Unloading/);
});

test('earliest start = the day after arrival (after unloading when later)', () => {
  assert.equal(earliestStart('2026-12-11'), '2026-12-12');
  assert.equal(earliestStart('2026-12-11', '2026-12-13'), '2026-12-14');
});

test('rolling delayed: amber after the rolling date, red after the red days; received / cancelled never delayed', () => {
  assert.equal(rollingFlag({ status: 'PLANNED', rolling: '2026-12-09' }, '2026-12-09', 3), 'ON_PLAN');
  assert.equal(rollingFlag({ status: 'PLANNED', rolling: '2026-12-09' }, '2026-12-10', 3), 'DELAYED_AMBER');
  assert.equal(rollingFlag({ status: 'PLANNED', rolling: '2026-12-09' }, '2026-12-12', 3), 'DELAYED_AMBER');
  assert.equal(rollingFlag({ status: 'PLANNED', rolling: '2026-12-09' }, '2026-12-13', 3), 'DELAYED_RED');
  assert.equal(rollingFlag({ status: 'RECEIVED', rolling: '2026-12-01' }, '2026-12-13', 3), 'RECEIVED');
  assert.equal(rollingFlag({ status: 'CANCELLED', rolling: '2026-12-01' }, '2026-12-13', 3), 'CANCELLED');
});

test('RM due this week: planned rows arriving by Sunday (overdue included), sections and MT', () => {
  assert.deepEqual(weekOf('2026-12-08'), { from: '2026-12-07', to: '2026-12-13' });
  const rows = [
    { status: 'PLANNED' as const, arrival: '2026-12-11', sectionKey: 'FL100X5', qtyMt: 10 },
    { status: 'PLANNED' as const, arrival: '2026-12-12', sectionKey: 'FL50X6', qtyMt: 5.5 },
    { status: 'PLANNED' as const, arrival: '2026-12-12', sectionKey: 'FL50X6', qtyMt: null },
    { status: 'PLANNED' as const, arrival: '2026-12-14', sectionKey: 'ISMC100X50', qtyMt: 8 },
    { status: 'RECEIVED' as const, arrival: '2026-12-09', sectionKey: 'FL50X8', qtyMt: 4 },
  ];
  assert.deepEqual(dueThisWeek(rows, '2026-12-08'), { rows: 3, sections: 2, mt: 15.5 });
});

test('a waiting line takes the earliest planned row of its supplier + section; none = stays Pending', () => {
  const rows = [
    { id: 1, status: 'PLANNED' as const, sectionKey: 'FL50X8', vendorMatch: true, arrival: '2026-12-14' },
    { id: 2, status: 'PLANNED' as const, sectionKey: 'FL50X8', vendorMatch: true, arrival: '2026-12-12' },
    { id: 3, status: 'PLANNED' as const, sectionKey: 'FL50X8', vendorMatch: false, arrival: '2026-12-10' },
    { id: 4, status: 'CANCELLED' as const, sectionKey: 'FL50X8', vendorMatch: true, arrival: '2026-12-09' },
  ];
  assert.equal(rowForLine(rows, 'FL50X8')?.id, 2);
  assert.equal(rowForLine(rows, 'FL50X6'), null);
});
