import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { callDueDate, forecastShifts, projectReadiness, revisedDateCovers } from '../src/lib/cockpit/readiness';
import { forecastCompletion, DEFAULT_FORECAST_SETTINGS } from '../src/lib/cockpit/forecast';

const cfg = { factoryLeadMinDays: 20, factoryLeadMaxDays: 25 };

test('readiness from the RM (Aanchal) promised date + factory lead 20–25 days', () => {
  const f = forecastCompletion(
    { dueDate: '2027-02-15', rmPendingKg: 10000, rmPromisedDate: '2026-12-10', fabBalanceKg: 10000, avgDailyKg: 5000, galvRequired: true, galvBalanceKg: 10000, galvTurnaroundDays: 7, inspectionBalanceKg: 10000, dispatchBalanceKg: 10000 },
    '2026-12-02',
    DEFAULT_FORECAST_SETTINGS,
  );
  const r = projectReadiness(f.steps, '2026-12-02', cfg)!;
  assert.equal(r.basis, 'RM');
  assert.equal(r.readyFrom, '2026-12-30');
  assert.equal(r.readyTo, '2027-01-04');
  assert.equal(callDueDate(r.readyFrom, 10), '2026-12-20');
});

test('readiness from the forecast stage before inspection when RM is in', () => {
  const steps = [
    { stage: 'Production', end: '2026-12-08' },
    { stage: 'Galvanizing', end: '2026-12-15' },
    { stage: 'Inspection', end: '2026-12-19' },
    { stage: 'Dispatch', end: '2026-12-21' },
  ];
  const r = projectReadiness(steps, '2026-12-02', cfg)!;
  assert.equal(r.basis, 'FORECAST');
  assert.equal(r.readyFrom, '2026-12-15');
  assert.equal(r.readyTo, '2026-12-15');
  // Only inspection left: ready today.
  assert.equal(projectReadiness([{ stage: 'Inspection', end: '2026-12-06' }], '2026-12-02', cfg)!.readyFrom, '2026-12-02');
});

test('no inspection stage = no projection (not required / already inspected)', () => {
  assert.equal(projectReadiness([{ stage: 'Production', end: '2026-12-08' }, { stage: 'Dispatch', end: '2026-12-09' }], '2026-12-02', cfg), null);
});

test('min > max is clamped; settings come from the caller', () => {
  const r = projectReadiness([{ stage: 'RM', end: '2026-12-10' }, { stage: 'Inspection', end: '2027-01-10' }], '2026-12-02', { factoryLeadMinDays: 30, factoryLeadMaxDays: 25 })!;
  assert.equal(r.readyFrom, '2027-01-04');
  assert.equal(r.readyTo, '2027-01-04');
});

test('forecast shifts list the first point, each move and the latest', () => {
  const p = (snapDate: string, forecastDate: string) => ({ snapDate, forecastDate, dueDate: '2026-12-20', slipDays: null, stage: 'Production' });
  const s = forecastShifts([p('2026-12-03', '2026-12-18'), p('2026-12-01', '2026-12-15'), p('2026-12-02', '2026-12-15'), p('2026-12-04', '2026-12-18')]);
  assert.deepEqual(
    s.map((x) => [x.snapDate, x.shiftDays]),
    [
      ['2026-12-01', null],
      ['2026-12-03', 3],
      ['2026-12-04', 0],
    ],
  );
  // minShiftDays hides small moves.
  assert.equal(forecastShifts([p('2026-12-01', '2026-12-15'), p('2026-12-02', '2026-12-16')], 3).length, 2);
  assert.deepEqual(forecastShifts([]), []);
});

test('a told revised date closes "inform client" only while it covers the forecast', () => {
  assert.equal(revisedDateCovers('2026-12-30', '2026-12-28'), true);
  assert.equal(revisedDateCovers('2026-12-30', '2026-12-30'), true);
  assert.equal(revisedDateCovers('2026-12-30', '2027-01-02'), false);
  assert.equal(revisedDateCovers(null, '2026-12-28'), false);
});

test('migration: additive, seeds settings and the snapshot job with auto_send off', () => {
  const dir = readdirSync('prisma/migrations').find((d) => d.endsWith('_completion_history_call_due'))!;
  const sql = readFileSync(`prisma/migrations/${dir}/migration.sql`, 'utf8');
  assert.ok(!/\bDROP\b/i.test(sql));
  assert.match(sql, /INSERT INTO completion_date_settings \(id\) VALUES \(1\) ON CONFLICT/);
  assert.match(sql, /'completion-forecast-snapshot'[\s\S]*FALSE\)\s*ON CONFLICT \(job_key\) DO NOTHING/);
  const jobs = readFileSync('src/modules/scheduler/server/jobs.ts', 'utf8');
  assert.ok(jobs.includes("'completion-forecast-snapshot'"));
});
