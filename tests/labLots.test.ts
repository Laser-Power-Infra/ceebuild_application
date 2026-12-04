import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isoWeek, judge, limitRemark, lotNo, lotSamples, overall, weeklyLots, type ParamLimit } from '../src/lib/qa/labLots';

test('ISO week and lot numbers', () => {
  assert.deepEqual(isoWeek('2026-12-07'), { year: 2026, week: 50, monday: '2026-12-07', sunday: '2026-12-13' });
  assert.equal(isoWeek('2026-12-06').week, 49);
  assert.equal(lotNo('CHEM', 2026, 9, 12, 'ISA 50x50x5'), 'CL-2026-W09-12-ISA50X50X5');
});

test('weekly lots per order + section with marks; current week flagged', () => {
  const e = (markNo: string, date: string, pcs: number) => ({ orderId: 1, poNumber: 'PO1', markNo, sectionKey: 'ISA50505', sectionLabel: 'ISA 50x50x5', date, pcs, kg: pcs * 2 });
  const lots = weeklyLots([e('M1', '2026-11-30', 2), e('M2', '2026-12-02', 7), e('M3', '2026-12-04', 9), e('M1', '2026-12-08', 1)], '2026-12-09');
  assert.equal(lots.length, 2);
  assert.equal(lots[0].pcs, 18);
  assert.deepEqual(lots[0].marks.map((m) => m.pcs), [2, 7, 9]);
  assert.equal(lots[0].current, false);
  assert.equal(lots[1].current, true);
});

test('samples: chemical once per heat, mechanical per heat per lot', () => {
  const lot = weeklyLots([{ orderId: 1, poNumber: 'PO1', markNo: 'M1', sectionKey: 'X', sectionLabel: 'X', date: '2026-12-01', pcs: 3, kg: 3 }], '2026-12-20')[0];
  assert.equal(lotSamples('CHEM', lot, ['H1', 'H2'], new Set(['H1'])).length, 1);
  assert.equal(lotSamples('MECH', lot, ['H1', 'H2'], new Set(['H1'])).length, 2);
  assert.equal(lotSamples('CHEM', lot, [], new Set())[0].heatNo, null);
});

test('judging: within limit / within tolerance / fail; pending limit never judged', () => {
  const C: ParamLimit = { param: 'C', unit: '%', min: null, max: 0.22, tolPlus: 0.02, tolMinus: null, isNo: 'IS 2062:2011', clause: null, status: 'APPROVED' };
  assert.equal(judge(0.2, C), 'PASS_LIMIT');
  assert.equal(judge(0.235, C), 'PASS_TOL');
  assert.equal(judge(0.25, C), 'FAIL');
  assert.equal(judge(0.25, { ...C, status: 'PENDING' }), 'NO_LIMIT');
  const YS: ParamLimit = { param: 'YS', unit: 'MPa', min: 250, max: null, tolPlus: null, tolMinus: null, isNo: null, clause: null, status: 'APPROVED' };
  assert.equal(judge(245, YS), 'FAIL');
  assert.match(limitRemark(C), /C ≤ 0\.22% · tolerance \+0\.02% – IS 2062:2011/);
  assert.equal(overall(['PASS_LIMIT', 'PASS_TOL'], 2), 'PASS');
  assert.equal(overall(['PASS_LIMIT'], 2), 'PENDING');
  assert.equal(overall(['PASS_LIMIT', 'FAIL'], 2), 'FAIL');
});

test('ISO week edges', () => {
  assert.deepEqual([isoWeek('2026-01-01').year, isoWeek('2026-01-01').week], [2026, 1]);
  assert.deepEqual([isoWeek('2025-12-29').year, isoWeek('2025-12-29').week], [2026, 1]);
  assert.deepEqual([isoWeek('2027-01-03').year, isoWeek('2027-01-03').week], [2026, 53]);
});
