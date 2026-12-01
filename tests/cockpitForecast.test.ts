import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_FORECAST_SETTINGS,
  addWorkingDays,
  dueTone,
  followUpOverdue,
  forecastCompletion,
  riskAction,
  workingDaysBetween,
  type ForecastInput,
} from '../src/lib/cockpit/forecast';

const base: ForecastInput = {
  dueDate: null,
  rmPendingKg: 0,
  rmPromisedDate: null,
  fabBalanceKg: 0,
  avgDailyKg: null,
  galvRequired: false,
  galvBalanceKg: 0,
  galvTurnaroundDays: null,
  inspectionBalanceKg: 0,
  dispatchBalanceKg: 0,
};

// 2026-12-01 is a Tuesday.
const TODAY = '2026-12-01';

test('working days skip Sunday (6-day week) and Saturday too in a 5-day week', () => {
  assert.equal(addWorkingDays('2026-12-04', 1), '2026-12-05'); // Fri -> Sat
  assert.equal(addWorkingDays('2026-12-05', 1), '2026-12-07'); // Sat -> Mon
  assert.equal(addWorkingDays('2026-12-04', 1, 5), '2026-12-07'); // Fri -> Mon
  assert.equal(workingDaysBetween('2026-12-05', '2026-12-08'), 2); // Mon, Tue
  assert.equal(workingDaysBetween('2026-12-08', '2026-12-05'), 0);
});

test('nothing left = forecast today, no due date = grey', () => {
  const r = forecastCompletion(base, TODAY);
  assert.equal(r.forecastDate, TODAY);
  assert.equal(r.status, 'grey');
  assert.equal(r.slipDays, null);
  assert.deepEqual(r.steps, []);
});

test('stages add up in sequence: RM promised, production at the actual rate, galv, inspection, dispatch', () => {
  const r = forecastCompletion(
    {
      ...base,
      dueDate: '2026-12-20',
      rmPendingKg: 10000,
      rmPromisedDate: '2026-12-05', // Sat
      fabBalanceKg: 20000,
      avgDailyKg: 5000, // 4 working days: Mon 7 .. Thu 10
      galvRequired: true,
      galvBalanceKg: 20000,
      galvTurnaroundDays: 6, // -> 16th
      inspectionBalanceKg: 20000, // 3 + 1 working days -> Mon 21st
      dispatchBalanceKg: 20000, // +1 -> 22nd
    },
    TODAY,
  );
  assert.deepEqual(
    r.steps.map((s) => [s.stage, s.end]),
    [
      ['RM', '2026-12-05'],
      ['Production', '2026-12-10'],
      ['Galvanizing', '2026-12-16'],
      ['Inspection', '2026-12-21'],
      ['Dispatch', '2026-12-22'],
    ],
  );
  assert.equal(r.forecastDate, '2026-12-22');
  assert.equal(r.slipDays, 2);
  assert.equal(r.status, 'red');
  assert.equal(r.delayingStage, 'Galvanizing'); // 6 days, the longest step
  assert.equal(riskAction(r.delayingStage), 'Expedite galvanizer');
});

test('defaults are used when no promised date / output / turnaround is known', () => {
  const r = forecastCompletion({ ...base, dueDate: '2027-02-01', rmPendingKg: 1000, fabBalanceKg: 1000, galvRequired: true, galvBalanceKg: 1000 }, TODAY);
  assert.equal(r.steps[0].end, '2026-12-16'); // +15 days RM default
  assert.match(r.steps[1].note, /default/);
  assert.equal(r.steps[2].days, DEFAULT_FORECAST_SETTINGS.galvDefaultDays);
  assert.equal(r.status, 'green');
  assert.equal(r.delayingStage, null);
});

test('amber within 3 days of the due date, past promised date counts from today', () => {
  const r = forecastCompletion({ ...base, dueDate: '2026-12-04', rmPendingKg: 500, rmPromisedDate: '2026-11-20', dispatchBalanceKg: 500 }, TODAY);
  assert.equal(r.steps[0].end, TODAY); // promised date already passed -> today
  assert.equal(r.forecastDate, '2026-12-02');
  assert.equal(r.status, 'amber');
  assert.equal(r.slipDays, -2);
  assert.equal(r.delayingStage, 'Dispatch');
});

test('galvanising is skipped for black (non-galvanised) orders', () => {
  const r = forecastCompletion({ ...base, galvRequired: false, galvBalanceKg: 5000, dispatchBalanceKg: 5000 }, TODAY);
  assert.deepEqual(r.steps.map((s) => s.stage), ['Dispatch']);
});

test('follow-up flag after 2 working days without response', () => {
  assert.equal(followUpOverdue('2026-11-27', null, '2026-11-30'), false); // Sat, Mon = 2
  assert.equal(followUpOverdue('2026-11-27', null, '2026-12-01'), true); // 3 working days
  assert.equal(followUpOverdue('2026-11-20', '2026-11-30', '2026-12-01'), false); // last follow-up resets
  assert.equal(followUpOverdue(null, null, TODAY), false);
});

test('due tone: overdue red, due within 2 days amber', () => {
  assert.equal(dueTone('2026-11-30', TODAY), 'red');
  assert.equal(dueTone('2026-12-03', TODAY), 'amber');
  assert.equal(dueTone('2026-12-04', TODAY), 'grey');
  assert.equal(dueTone(null, TODAY), 'grey');
});
