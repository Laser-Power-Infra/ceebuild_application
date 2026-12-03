import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { RULE_SUFFIX, evaluateParams, isRuleOnly, type QapParamDef } from '../src/lib/qa/qapParams';
import { inWorkStage, lineStatus, linesForStage, stageSummary } from '../src/lib/qa/qapStage';

// The seeded master's lines (sl, app_stage, lot_type) straight from the migration.
const SQL = readFileSync('prisma/migrations/20261203150000_qap_parameters/migration.sql', 'utf8');
const SEEDED = [...SQL.matchAll(/^SELECT s\.id, E'([\d.]+)', \d+, E'[^']*', E'([^']*)',[\s\S]*?E'(RM_LOT|FAB_LOT|GALV_LOT|CONSIGNMENT|ORDER)', \d+\s*$/gm)].map((m) => ({ sl: m[1], appStage: m[2], lotType: m[3] }));
const sls = (stage: Parameters<typeof linesForStage>[1]) => linesForStage(SEEDED, stage).map((l) => l.sl);

test('seeded lines parsed', () => {
  assert.equal(SEEDED.length, 40);
});

test('receipt stage = RM-lot lines + receipt-stage order lines', () => {
  assert.deepEqual(sls('RECEIPT'), ['1.1', '1.2', '1.3', '1.4', '1.5', '1.6', '1.10', '6.1', '6.2']);
});

test('fabrication stage = production lines (QAP stages 2-4)', () => {
  assert.deepEqual(sls('FABRICATION'), ['2.1', '2.2', '2.3', '2.4', '2.5', '2.6', '2.7', '3.1', '4.1', '4.2', '4.3', '4.4']);
});

test('galvanizing stage = galvanizing lines + every galv-lot line', () => {
  assert.deepEqual(sls('GALVANIZING'), ['1.8', '5.1', '5.2', '5.3', '5.4', '5.5', '5.6', '5.7', '5.8', '5.9', '6.3']);
});

test('dispatch lines are on no work screen', () => {
  for (const sl of ['6.4', '7.1', '7.5']) {
    const l = SEEDED.find((x) => x.sl === sl)!;
    assert.ok(!inWorkStage(l, 'RECEIPT') && !inWorkStage(l, 'FABRICATION') && !inWorkStage(l, 'GALVANIZING'), sl);
  }
});

const ev = (o: Partial<Parameters<typeof lineStatus>[2][number]>) => ({ sl: '5.3', lotType: 'GALV_LOT', lotId: 4, markNo: null, sampleCount: 1, status: 'PASS', voided: false, ...o });

test('line status on a lot: pending / OK / out of limit', () => {
  const line = { sl: '5.3', lotType: 'GALV_LOT' };
  const lot = { lotType: 'GALV_LOT' as const, id: 4, marks: ['SC-1'] };
  const c = (done: number, failed = 0) => [{ sl: '5.3', lotType: 'GALV_LOT' as const, lotId: 4, done, required: 3, failed }, { sl: '5.3', lotType: 'GALV_LOT' as const, lotId: 9, done: 0, required: 5, failed: 0 }];
  assert.equal(lineStatus(line, c(1), [ev({})], lot).state, 'PENDING');
  const ok = lineStatus(line, c(3), [ev({ sampleCount: 3 })], lot);
  assert.deepEqual([ok.state, ok.done, ok.required], ['OK', 3, 3]);
  // A failed record on the lot (or on the order with a mark of the lot) = out of limit.
  assert.equal(lineStatus(line, c(3, 1), [ev({ sampleCount: 3 }), ev({ status: 'FAIL' })], lot).state, 'OUT_OF_LIMIT');
  assert.equal(lineStatus(line, c(3), [ev({ sampleCount: 3 }), ev({ lotType: 'ORDER', lotId: null, markNo: 'sc-1', status: 'FAIL' })], lot).state, 'OUT_OF_LIMIT');
  // Other lots' failures and voided records do not count.
  assert.equal(lineStatus(line, c(3), [ev({ sampleCount: 3 }), ev({ lotId: 9, status: 'FAIL' }), ev({ status: 'FAIL', voided: true })], lot).state, 'OK');
});

test('line status without a counter / without a lot', () => {
  const line = { sl: '1.5', lotType: 'ORDER' };
  assert.equal(lineStatus(line, [], [], null).state, 'PENDING');
  assert.equal(lineStatus(line, [], [ev({ sl: '1.5', lotType: 'ORDER', lotId: null })], null).state, 'OK');
  // Whole order: counters of every lot summed.
  const st = lineStatus({ sl: '2.3', lotType: 'FAB_LOT' }, [{ sl: '2.3', lotType: 'FAB_LOT', lotId: 1, done: 4, required: 4, failed: 0 }, { sl: '2.3', lotType: 'FAB_LOT', lotId: 2, done: 1, required: 4, failed: 0 }], [], null);
  assert.deepEqual([st.state, st.done, st.required], ['PENDING', 5, 8]);
  assert.deepEqual(stageSummary([st, { state: 'OK', done: 0, required: null, failed: 0, records: 1 }]), { PENDING: 1, OK: 1, OUT_OF_LIMIT: 0 });
});

const P = (o: Partial<QapParamDef> & { code: string }): QapParamDef => ({ name: o.code, ptype: 'number', unit: 'mm', minValue: null, maxValue: null, target: null, expected: null, ruleText: null, ruleFn: null, tolMinus: null, tolPlus: null, perScope: 'piece', evidence: false, ...o });

test('rule-only parameters take a PASS / FAIL against the rule', () => {
  const hole = P({ code: 'HOLE_DIA', ruleText: 'per drawing' });
  assert.ok(isRuleOnly(hole));
  assert.ok(!isRuleOnly(P({ code: 'C', maxValue: 0.22, ruleText: 'x' })));
  assert.ok(!isRuleOnly(P({ code: 'DFT_LOCAL_MIN', ruleText: 'ISO 1461', ruleFn: 'MIN_OF:DFT_READINGS' })));
  assert.ok(!isRuleOnly(P({ code: 'NOTE', ptype: 'text', ruleText: 'free text' })));

  const pass = evaluateParams([hole], { HOLE_DIA: '17.5', [`HOLE_DIA${RULE_SUFFIX}`]: 'PASS' });
  assert.deepEqual(pass.values, [{ code: 'HOLE_DIA', text: 'PASS', num: 17.5, list: null, ok: true }]);
  assert.equal(pass.violations.length, 0);

  const fail = evaluateParams([hole], { HOLE_DIA: '19', [`HOLE_DIA${RULE_SUFFIX}`]: 'FAIL' });
  assert.equal(fail.values[0].ok, false);
  assert.deepEqual(fail.violations, [{ code: 'HOLE_DIA', name: 'HOLE_DIA', value: '19 (FAIL)', limit: 'per drawing', unit: 'mm' }]);

  // Verdict alone (no reading) is a record too; no verdict = reading only, as before.
  const only = evaluateParams([hole], { [`HOLE_DIA${RULE_SUFFIX}`]: 'fail' });
  assert.deepEqual([only.values[0].text, only.values[0].ok, only.violations.length], ['FAIL', false, 1]);
  assert.deepEqual(evaluateParams([hole], { HOLE_DIA: '17' }).values[0].ok, null);
  assert.throws(() => evaluateParams([hole], { [`HOLE_DIA${RULE_SUFFIX}`]: 'maybe' }), /PASS or FAIL/);
  // A verdict on a parameter with limits is ignored (limits decide).
  const lim = evaluateParams([P({ code: 'C', maxValue: 0.22 })], { C: '0.3', [`C${RULE_SUFFIX}`]: 'PASS' });
  assert.equal(lim.values[0].ok, false);
});
