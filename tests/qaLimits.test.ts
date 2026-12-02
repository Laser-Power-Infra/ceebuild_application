import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  boundsOf,
  doneSamples,
  evaluateRecord,
  firstPieceGate,
  firstPiecePassed,
  galvReleaseShort,
  groupForNcr,
  ncrCloseError,
  ncrFlags,
  parsePair,
  requiredSamples,
  samplingFlags,
  samplingStatus,
  sumByMark,
  type CheckLine,
  type SamplingLot,
} from '../src/lib/qa/limits';
import { blockingFlagsForCall } from '../src/lib/qa/flags';

const line = (over: Partial<CheckLine>): CheckLine => ({
  code: 'X',
  label: 'X',
  qapSl: '2.3',
  form: 'STAGE',
  stage: 'CUTTING',
  readingKeys: ['actLength'],
  refKey: 'drgLength',
  minValue: null,
  maxValue: null,
  tolMinus: 2,
  tolPlus: 2,
  tolPct: false,
  unit: 'mm',
  sampling: 'NONE',
  sampleN: null,
  sampleM: null,
  active: true,
  ...over,
});

test('cut length tolerance on the drawing length', () => {
  const l = line({ code: 'CUT_LEN', label: 'Cut length' });
  const v = evaluateRecord([l], 'STAGE', 'CUTTING', {}, [
    { markNo: 'A1', drgLength: '1000', actLength: '1001.5' },
    { markNo: 'A2', drgLength: '1000', actLength: '997' },
    { markNo: 'A3', drgLength: '1000', actLength: '' },
  ]);
  assert.equal(v.length, 1);
  assert.equal(v[0].markNo, 'A2');
  assert.equal(v[0].lo, 998);
  // other stage / form: not checked
  assert.equal(evaluateRecord([l], 'STAGE', 'WELDING', {}, [{ drgLength: '1000', actLength: '5' }]).length, 0);
});

test('req / act text and percent tolerance', () => {
  assert.deepEqual(parsePair('18 / 18.6'), { req: 18, act: 18.6 });
  assert.equal(parsePair('ok'), null);
  const hole = line({ code: 'HOLE', stage: 'DRILLING', readingKeys: ['holeDia'], refKey: null, tolMinus: 0, tolPlus: 0.5 });
  assert.equal(evaluateRecord([hole], 'STAGE', 'DRILLING', {}, [{ holeDia: '18 / 18.6' }]).length, 1);
  assert.equal(evaluateRecord([hole], 'STAGE', 'DRILLING', {}, [{ holeDia: '18 / 18.4' }]).length, 0);
  const kg = line({ form: 'RM_INCOMING', stage: null, readingKeys: ['actKgM'], refKey: 'stdKgM', tolMinus: 2.5, tolPlus: 2.5, tolPct: true });
  assert.deepEqual(boundsOf(kg, 10), { lo: 9.75, hi: 10.25 });
});

test('fillet: minimum = required, coating mean vs header + absolute minimum per reading', () => {
  const fillet = line({ code: 'FIL', stage: 'WELDING', readingKeys: ['filletAct'], refKey: 'filletReq', tolMinus: 0, tolPlus: null });
  assert.equal(evaluateRecord([fillet], 'STAGE', 'WELDING', {}, [{ filletReq: '6', filletAct: '5.5' }, { filletReq: '6', filletAct: '8' }]).length, 1);
  const each = line({ code: 'G1', form: 'GALVANIZING', stage: null, readingKeys: ['r1', 'r2', 'r3', 'r4', 'r5'], refKey: null, minValue: 70, tolMinus: null, tolPlus: null });
  const mean = line({ code: 'G2', form: 'GALVANIZING', stage: null, readingKeys: ['MEAN'], refKey: 'header.requiredMicron', minValue: 85, tolMinus: 0, tolPlus: null });
  const v = evaluateRecord([each, mean], 'GALVANIZING', null, { requiredMicron: '90' }, [{ markNo: 'B1', r1: '65', r2: '90', r3: '95', r4: '100', r5: '100' }]);
  assert.deepEqual(v.map((x) => x.code).sort(), ['G1']); // mean 90 >= 90
  const v2 = evaluateRecord([each, mean], 'GALVANIZING', null, { requiredMicron: '100' }, [{ markNo: 'B1', r1: '75', r2: '90', r3: '95', r4: '100', r5: '100' }]);
  assert.deepEqual(v2.map((x) => x.code), ['G2']);
  const g = groupForNcr([...v, ...v2]);
  assert.equal(g.length, 1);
  assert.equal(g[0].markNo, 'B1');
  assert.match(g[0].defect, /min 70/);
});

test('NCR close rules', () => {
  const ok = { disposition: 'REWORK', approvedBy: null, rootCause: 'Wrong stop', correctiveAction: 'Stop reset', closedDate: '2026-12-02' };
  assert.equal(ncrCloseError(ok), null);
  assert.match(ncrCloseError({ ...ok, disposition: 'USE_AS_IS' })!, /approval/);
  assert.match(ncrCloseError({ ...ok, disposition: null })!, /disposition/);
  assert.match(ncrCloseError({ ...ok, rootCause: ' ' })!, /root cause/);
});

test('open NCR blocks the call for its mark only', () => {
  const flags = ncrFlags(
    [
      { id: 1, ncrNo: 'NCR/X/001', status: 'OPEN', lotType: 'ORDER', lotId: null, lotLabel: 'Whole order', markNo: 'a1', defect: 'x' },
      { id: 2, ncrNo: 'NCR/X/002', status: 'CLOSED', lotType: 'FAB_LOT', lotId: 3, lotLabel: 'L', markNo: null, defect: 'x' },
      { id: 3, ncrNo: 'NCR/X/003', status: 'OPEN', lotType: 'GALV_LOT', lotId: 4, lotLabel: 'G', markNo: null, defect: 'x' },
    ],
    (t, id) => (t === 'GALV_LOT' && id === 4 ? ['B1', 'B2'] : []),
  );
  assert.equal(flags.length, 2);
  assert.equal(blockingFlagsForCall(flags, ['A1']).length, 1);
  assert.equal(blockingFlagsForCall(flags, ['B2']).length, 1);
  assert.equal(blockingFlagsForCall(flags, ['C9']).length, 0);
});

test('sampling: required vs done per lot', () => {
  const lot: SamplingLot = { lotType: 'FAB_LOT', id: 7, label: 'Fab lot', marks: ['A1', 'A2'], pieces: 45, piecesByStage: { WELDING: 0, CUTTING: 45 }, heats: 2 };
  assert.equal(requiredSamples(line({ sampling: 'ALL' }), lot), 45);
  assert.equal(requiredSamples(line({ sampling: 'PER_LOT', sampleN: 2 }), lot), 2);
  assert.equal(requiredSamples(line({ sampling: 'N_PER_M', sampleN: 1, sampleM: 10 }), lot), 5);
  assert.equal(requiredSamples(line({ sampling: 'PER_HEAT', sampleN: 1 }), lot), 2);
  assert.equal(requiredSamples(line({ sampling: 'ALL', stage: 'WELDING' }), lot), 0); // no welded marks
  const l = line({ code: 'CUT_LEN', label: 'Cut length', sampling: 'N_PER_M', sampleN: 1, sampleM: 10 });
  const recs = [
    { form: 'STAGE', stage: 'CUTTING', lotType: 'FAB_LOT', lotId: 7, markNo: null, rows: [{ markNo: 'A1', actLength: '1000', pcs: '2' }, { markNo: 'A2', actLength: '' }] },
    { form: 'STAGE', stage: 'CUTTING', lotType: 'ORDER', lotId: null, markNo: null, rows: [{ markNo: 'A2', actLength: '500' }, { markNo: 'Z9', actLength: '500' }] },
  ];
  assert.equal(doneSamples(l, lot, recs), 3);
  const st = samplingStatus([l], [lot], recs);
  assert.deepEqual(st.map((s) => [s.required, s.done]), [[5, 3]]);
  const f = samplingFlags(st, [l], [lot]);
  assert.equal(f.length, 1);
  assert.match(f[0].label, /3 OF 5/);
});

test('first-piece rule', () => {
  assert.deepEqual(firstPieceGate({ operation: 'CROPPING', alreadyDone: 0, pieces: 1, passed: false }), { ok: true, stage: 'CUTTING' });
  assert.equal(firstPieceGate({ operation: 'CROPPING', alreadyDone: 1, pieces: 5, passed: false }).ok, false);
  assert.equal(firstPieceGate({ operation: 'CROPPING', alreadyDone: 1, pieces: 5, passed: true }).ok, true);
  assert.equal(firstPieceGate({ operation: 'NUMBERING', alreadyDone: 0, pieces: 50, passed: false }).ok, true);
  const r = { stage: 'CUTTING', result: 'PASS', markNo: null, machine: 'UP-1', rowMarks: ['A1'], badNcr: false };
  assert.equal(firstPiecePassed([r], 'CUTTING', 'a1', 'up-1'), true);
  assert.equal(firstPiecePassed([r], 'CUTTING', 'A1', 'UP-2'), false); // other setup
  assert.equal(firstPiecePassed([{ ...r, machine: null }], 'CUTTING', 'A1', 'UP-2'), true);
  assert.equal(firstPiecePassed([{ ...r, badNcr: true }], 'CUTTING', 'A1', 'UP-1'), false);
  assert.equal(firstPiecePassed([{ ...r, result: 'FAIL' }], 'CUTTING', 'A1', 'UP-1'), false);
});

test('4.1 release per fab lot covers the OUT challan', () => {
  const released = sumByMark([{ markNo: 'a1', pieces: 10 }, { markNo: 'A2', pieces: 5 }, { markNo: 'A1', pieces: 5 }]);
  const sent = sumByMark([{ markNo: 'A1', pieces: 12 }]);
  assert.deepEqual(galvReleaseShort(released, sent, sumByMark([{ markNo: 'A1', pieces: 3 }, { markNo: 'A2', pieces: 5 }])), []);
  assert.deepEqual(galvReleaseShort(released, sent, sumByMark([{ markNo: 'A1', pieces: 4 }, { markNo: 'A3', pieces: 1 }])), [
    { markNo: 'A1', released: 15, sent: 12, wanted: 4 },
    { markNo: 'A3', released: 0, sent: 0, wanted: 1 },
  ]);
});
