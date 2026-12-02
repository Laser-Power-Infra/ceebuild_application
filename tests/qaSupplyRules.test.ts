import { test } from 'node:test';
import assert from 'node:assert/strict';
import { QA_FORMS, formDef, instrumentProblems, instrumentUsable } from '../src/lib/qa/forms';
import { SUPPLY_CONDITIONS, makeText, makesFor } from '../src/lib/vendor/supplyConditions';
import { runReceiptChecks } from '../src/lib/vendor/checks';
import { evaluateChecklist } from '../src/lib/inspection/core';

const INST = [
  { instrumentNo: 'MT-01', active: true, dueDate: '2027-01-31' },
  { instrumentNo: 'CTG-02', active: true, dueDate: '2026-11-30' },
  { instrumentNo: 'WG-03', active: false, dueDate: '2027-06-30' },
];
const CFG = { tolPlusMm: 30, qtyTolPct: 5, underweightPct: 5, scrapRate: null, stdKgPerM: {} };

test('F-09: only instruments in calibration on the record date are usable', () => {
  assert.equal(instrumentUsable(INST[0], '2026-12-02'), true);
  assert.equal(instrumentUsable(INST[1], '2026-12-02'), false);
  assert.equal(instrumentUsable(INST[1], '2026-11-30'), true);
  assert.equal(instrumentUsable(INST[2], '2026-12-02'), false);
  assert.equal(instrumentUsable(undefined, '2026-12-02'), false);
  const f01 = formDef('RM_INCOMING')!;
  assert.deepEqual(instrumentProblems(f01, { instrument: 'mt-01' }, INST, '2026-12-02'), []);
  assert.deepEqual(instrumentProblems(f01, { instrument: '' }, INST, '2026-12-02'), []);
  assert.match(instrumentProblems(f01, { instrument: 'CTG-02' }, INST, '2026-12-02')[0], /past due/);
  assert.match(instrumentProblems(f01, { instrument: 'X-9' }, INST, '2026-12-02')[0], /not in the F-09/);
  assert.match(instrumentProblems(formDef('GALVANIZING')!, { gauge: 'WG-03' }, INST, '2026-12-02')[0], /inactive/);
  for (const f of QA_FORMS) for (const h of f.header) if (/F-09/.test(h.label)) assert.ok(h.instrument, `${f.formNo} ${h.key}`);
});

test('supply conditions + approved makes per section', () => {
  assert.equal(SUPPLY_CONDITIONS.length, 4);
  assert.ok(/TC/.test(SUPPLY_CONDITIONS[1]) && /spacer/.test(SUPPLY_CONDITIONS[3]));
  const src = [
    { material: 'ISA', makes: 'SAIL, JSW' },
    { material: 'FLAT', makes: 'Tata; RINL' },
    { material: 'ISMC100X50', makes: 'Jindal' },
    { material: 'PLATE', makes: 'Old Mill', active: false },
  ];
  assert.deepEqual(makesFor('ISA50X50X6', src), ['SAIL', 'JSW']);
  assert.deepEqual(makesFor('FLAT50X6', src), ['Tata', 'RINL']);
  assert.deepEqual(makesFor('50X6', src), ['Tata', 'RINL']);
  assert.deepEqual(makesFor('ISMC100X50', src), ['Jindal']);
  assert.deepEqual(makesFor('PLATE10', src), []);
  assert.equal(makeText('PLATE10', src), 'Standard makes as per IS 2062 (mill TC)');
  assert.deepEqual(makesFor('ISMC75', [{ material: 'ALL', makes: 'Any IS 2062 mill' }]), ['Any IS 2062 mill']);
});

test('RM receipt: bundling / spacer failures become vendor notice items (accepted, no debit)', () => {
  const items = runReceiptChecks({ date: '2026-12-02', millTc: true, invoiceRate: null, bundlingOk: false, spacersOk: false }, [], [], CFG);
  assert.deepEqual(items.map((i) => i.code), ['BUNDLING', 'SPACERS']);
  assert.ok(items.every((i) => i.decision === 'ACCEPTED_DEBIT' && i.debit === 0));
  assert.deepEqual(runReceiptChecks({ date: '2026-12-02', millTc: true, invoiceRate: null, bundlingOk: true, spacersOk: null }, [], [], CFG), []);
});

test('inspection call checklist: QAP 8.1 notice item (red -> Admin override)', () => {
  const base = { lines: [{ markNo: 'A1', inspQty: 2, drawingNo: 'D1', sectionKey: 'ISA50X50X6' }], orderDrawingApproved: true, stageAccepted: new Map([['A1', 2]]), galvanised: new Map([['A1', 2]]), rmLots: [{ sectionKey: 'ISA50X50X6', heatNo: 'H1' }], checkQap: true, checkCalibration: true, calibrationValidTill: '2027-01-01', checkPacking: true, today: '2026-12-02' };
  assert.equal(evaluateChecklist(base).some((i) => i.key === 'notice'), false);
  assert.equal(evaluateChecklist({ ...base, noticeProblem: 'Only 1 working day' }).find((i) => i.key === 'notice')!.ok, false);
  assert.equal(evaluateChecklist({ ...base, noticeProblem: null }).find((i) => i.key === 'notice')!.ok, true);
});
