import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  DEFAULT_FORMATS,
  evaluateParams,
  expandClauses,
  is2500Sample,
  iso1461Minimum,
  limitLabel,
  lineCounters,
  linesOfFormat,
  lotTypesFor,
  nearestTemplate,
  requiredCount,
  type QapParamDef,
} from '../src/lib/qa/qapParams';
import { STAGE_FORM_NO, formDef, formNoFor } from '../src/lib/qa/forms';
import { annexureBTable, appendAnnexureB } from '../src/lib/qap/annexureB';
import { PDFDocument } from 'pdf-lib';

const SQL = readFileSync('prisma/migrations/20261203150000_qap_parameters/migration.sql', 'utf8');

const P = (o: Partial<QapParamDef> & { code: string }): QapParamDef => ({
  name: o.code,
  ptype: 'number',
  unit: null,
  minValue: null,
  maxValue: null,
  target: null,
  expected: null,
  ruleText: null,
  ruleFn: null,
  tolMinus: null,
  tolPlus: null,
  perScope: 'piece',
  evidence: false,
  ...o,
});

test('migration seeds the Rev 3 spec: 40 lines, 165 parameters, no semicolon inside a statement', () => {
  const lineInserts = SQL.match(/INSERT INTO qap_param_lines/g) ?? [];
  assert.equal(lineInserts.length, 40);
  const paramRows = SQL.match(/^\s*\(E'[A-Z0-9_]+', E'.*?, \d+\),?$/gm) ?? [];
  assert.equal(paramRows.length, 165);
  // The migration runner splits on ';': every chunk must be a whole statement (balanced quotes).
  for (const chunk of SQL.split(';')) assert.equal((chunk.match(/'/g) ?? []).length % 2, 0, chunk.slice(0, 120));
  assert.ok(/ON CONFLICT DO NOTHING/.test(SQL));
  assert.ok(!/^\s*(DROP|DELETE|UPDATE|ALTER) /m.test(SQL));
  // Every line got a sampling basis and Puja's format numbers are attached.
  assert.ok(SQL.includes("E'F-02'") && SQL.includes("E'F-07'") && SQL.includes("E'F-06'"));
});

test('IS 2500 level II sample sizes and the sampling bases', () => {
  assert.equal(is2500Sample(1), 1);
  assert.equal(is2500Sample(8), 2);
  assert.equal(is2500Sample(40), 8);
  assert.equal(is2500Sample(500), 50);
  assert.equal(requiredCount('ALL', null, { pieces: 37, marks: 4 }, 10), 37);
  assert.equal(requiredCount('PCT', null, { pieces: 37, marks: 4 }, 10), 4);
  assert.equal(requiredCount('PCT', null, { pieces: 0, marks: 0 }, 10), 0);
  assert.equal(requiredCount('EACH_LOT', 1, { pieces: 37, marks: 4 }, 10), 1);
  assert.equal(requiredCount('FIRST_PIECE', null, { pieces: 37, marks: 4 }, 10), 4);
  assert.equal(requiredCount('FIXED', 4, { pieces: 10, marks: 1 }, 10), 4);
  assert.equal(requiredCount('NONE', null, { pieces: 10, marks: 1 }, 10), 0);
});

test('limits: min / max, target ± tolerance, pass_fail, computed ISO 1461 local minimum', () => {
  const params = [
    P({ code: 'C', maxValue: 0.22, unit: '%' }),
    P({ code: 'UTS', minValue: 410 }),
    P({ code: 'ENV_W', target: '415', tolMinus: 0, tolPlus: 5 }),
    P({ code: 'RESULT', ptype: 'pass_fail' }),
  ];
  const ok = evaluateParams(params, { C: '0.18', UTS: '450', ENV_W: '418', RESULT: 'PASS' });
  assert.equal(ok.violations.length, 0);
  assert.equal(ok.values.length, 4);
  const bad = evaluateParams(params, { C: '0.25', UTS: '400', ENV_W: '414', RESULT: 'FAIL' });
  assert.deepEqual(bad.violations.map((v) => v.code), ['C', 'UTS', 'ENV_W', 'RESULT']);
  // Blank parameters are skipped; a non-number is refused.
  assert.equal(evaluateParams(params, { C: '' }).values.length, 0);
  assert.throws(() => evaluateParams(params, { C: 'abc' }), /must be a number/);

  const galv = [
    P({ code: 'STEEL_T' }),
    P({ code: 'DFT_READINGS', ptype: 'number_list' }),
    P({ code: 'DFT_LOCAL_MIN', ruleFn: 'MIN_OF:DFT_READINGS|ISO1461_LOCAL:STEEL_T' }),
    P({ code: 'DFT_AVG', minValue: 86, ruleFn: 'AVG_OF:DFT_READINGS' }),
  ];
  assert.deepEqual(iso1461Minimum(8), { local: 70, mean: 85 });
  const g1 = evaluateParams(galv, { STEEL_T: '8', DFT_READINGS: '90 95 88 92 100' });
  assert.equal(g1.violations.length, 0);
  assert.equal(g1.values.find((v) => v.code === 'DFT_LOCAL_MIN')!.num, 88);
  const g2 = evaluateParams(galv, { STEEL_T: '8', DFT_READINGS: '90, 65, 88, 92, 80' });
  assert.deepEqual(g2.violations.map((v) => v.code), ['DFT_LOCAL_MIN', 'DFT_AVG']);
});

test('sampling counters: lot events + whole-order events by mark; FAIL does not count', () => {
  const lines = [{ sl: '2.3', lotType: 'FAB_LOT', samplingBasis: 'PCT', samplingMin: null }];
  const lots = [{ lotType: 'FAB_LOT' as const, id: 7, label: 'Fab lot 7', marks: ['SC-1', 'SC-2'], pieces: 40 }];
  const ev = [
    { lineSl: '2.3', lotType: 'ORDER', lotId: null, markNo: 'sc-1', sampleCount: 2, hasFile: false, status: 'PASS' },
    { lineSl: '2.3', lotType: 'FAB_LOT', lotId: 7, markNo: null, sampleCount: 1, hasFile: false, status: 'FAIL' },
    { lineSl: '2.3', lotType: 'ORDER', lotId: null, markNo: 'XX-9', sampleCount: 5, hasFile: false, status: 'PASS' },
  ];
  const [c] = lineCounters(lines, lots, ev, 10);
  assert.deepEqual({ required: c.required, done: c.done, failed: c.failed }, { required: 4, done: 2, failed: 1 });
  assert.deepEqual(lotTypesFor({ lotType: 'RM_LOT' }), ['RM_LOT', 'ORDER']);
  assert.deepEqual(lotTypesFor({ lotType: 'ORDER' }), ['ORDER']);
});

test("formats follow Puja's numbering; legacy QA formats renumbered", () => {
  assert.deepEqual(expandClauses('2.2–2.5, 2.7'), ['2.2', '2.3', '2.4', '2.5', '2.7']);
  const lines = ['1.3', '2.2', '2.4', '2.6', '3.1', '4.2', '5.4', '7.1'].map((sl) => ({ sl, formatCode: null }));
  assert.deepEqual(linesOfFormat('F-02', DEFAULT_FORMATS, lines).map((l) => l.sl), ['2.2', '2.4']);
  assert.deepEqual(linesOfFormat('F-06', DEFAULT_FORMATS, lines).map((l) => l.sl), ['4.2']);
  assert.equal(formNoFor(formDef('STAGE'), 'FIT_UP'), 'F-03');
  assert.equal(formNoFor(formDef('STAGE'), 'WELDING'), 'F-04');
  assert.equal(STAGE_FORM_NO.CUTTING, 'F-02');
  assert.equal(formDef('GALVANIZING')!.formNo, 'F-07');
  assert.equal(formDef('FINAL')!.formNo, 'F-08');
  assert.equal(formDef('DISPATCH_CLEARANCE')!.formNo, 'F-08');
});

test('nearest template: keyword match, then approved, then newest', () => {
  const sets = [
    { id: 1, status: 'APPROVED', matchKeywords: 'MSDSS, substation, structure' },
    { id: 2, status: 'APPROVED', matchKeywords: 'fencing, fence, DTR' },
    { id: 3, status: 'SUPERSEDED', matchKeywords: 'fencing, fence, DTR, assam' },
  ];
  assert.equal(nearestTemplate(sets, 'Assam DTR fencing work')!.id, 2);
  assert.equal(nearestTemplate(sets, 'Steel supporting structures for MSDSS')!.id, 1);
  assert.equal(nearestTemplate(sets, 'unknown')!.id, 2);
  assert.equal(nearestTemplate([], 'x'), null);
});

test('Annexure B: one row per parameter, appended to the QAP PDF', async () => {
  const lines = [{ sl: '1.1', params: [P({ code: 'C', name: 'Carbon', maxValue: 0.22, unit: '%', perScope: 'rm_lot' }), P({ code: 'TC_NO', ptype: 'text', evidence: true })] }];
  const rows = annexureBTable(lines);
  assert.deepEqual(rows[0], ['1.1', 'C', 'Carbon', 'number', '%', '≤ 0.22', 'rm_lot', '']);
  assert.equal(rows[1][7], 'Yes');
  assert.equal(limitLabel(P({ code: 'X', target: '415', tolMinus: 0, tolPlus: 5 })), 'target 415 (−0 / +5)');
  const base = await PDFDocument.create();
  base.addPage();
  const out = await appendAnnexureB(await base.save(), { qapNo: 'CB/QAP/MSDSS/001', rev: '3', lines });
  assert.equal((await PDFDocument.load(out)).getPageCount(), 2);
});
