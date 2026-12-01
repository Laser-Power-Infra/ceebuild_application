import { test } from 'node:test';
import assert from 'node:assert/strict';
import { blockingFlagsForCall, computeFlags, groupByLot, nablOpen, type FlagInput, type FlagRecord } from '../src/lib/qa/flags';
import { calibrationStatus, coatingMean } from '../src/lib/qa/forms';

const base = (over: Partial<FlagInput> = {}): FlagInput => ({
  hasQap: true,
  rmLots: [],
  stockLots: [],
  fabLots: [],
  galvLots: [],
  consignments: [],
  hasBoughtOuts: false,
  records: [],
  instruments: [{ instrumentNo: 'TAPE-1', active: true, dueDate: '2027-06-30', hasCert: true }],
  today: '2026-12-01',
  ...over,
});
const rec = (r: Partial<FlagRecord>): FlagRecord => ({ form: 'NABL_REPORT', lotType: 'STOCK', lotId: 1, stage: null, markNo: null, hasFile: true, result: 'PASS', ...r });

test('stock lot without TC: NABL TEST TO BE ARRANGED until the NABL report file is uploaded', () => {
  const lots = { stockLots: [{ id: 1, label: 'Stock #1', marks: ['A1'] }] };
  assert.deepEqual(computeFlags(base(lots)).map((f) => f.label), ['NABL TEST TO BE ARRANGED']);
  // A record without the file does not close it, a FAIL does not either.
  assert.equal(computeFlags(base({ ...lots, records: [rec({ hasFile: false })] })).length, 1);
  assert.equal(computeFlags(base({ ...lots, records: [rec({ result: 'FAIL' })] })).length, 1);
  assert.equal(computeFlags(base({ ...lots, records: [rec({})] })).length, 0);
  // Also shown without a QAP (lot traceability is always flagged).
  assert.equal(computeFlags(base({ ...lots, hasQap: false })).length, 1);
});

test('receipt lot: TC on the receipt = no NABL flag; incoming record needed only with a QAP', () => {
  const rmLots = [{ id: 7, label: 'R1', hasTc: true, marks: [] }];
  assert.deepEqual(computeFlags(base({ rmLots })).map((f) => f.code), ['RM_INCOMING']);
  assert.deepEqual(computeFlags(base({ rmLots, hasQap: false })), []);
  assert.deepEqual(computeFlags(base({ rmLots, records: [rec({ form: 'RM_INCOMING', lotType: 'RM_LOT', lotId: 7, hasFile: false })] })), []);
  assert.equal(nablOpen(false, []), true);
  assert.equal(nablOpen(true, []), false);
});

test('fab, galv lots and consignment flags close with their records', () => {
  const i = base({ fabLots: [{ id: 3, label: 'Fab 3', marks: ['B1'] }], galvLots: [{ id: 4, label: 'GI 4', marks: ['B1'] }], consignments: [{ id: 9, label: 'C9', marks: [] }] });
  assert.deepEqual(computeFlags(i).map((f) => f.code).sort(), ['DPT', 'FINAL', 'GALV', 'STAGE']);
  const closed = computeFlags({
    ...i,
    records: [
      rec({ form: 'STAGE', lotType: 'ORDER', lotId: null, stage: 'WELDING', markNo: 'b1', hasFile: false }),
      rec({ form: 'STAGE', lotType: 'FAB_LOT', lotId: 3, stage: 'DPT', hasFile: false }),
      rec({ form: 'GALVANIZING', lotType: 'GALV_LOT', lotId: 4 }),
      rec({ form: 'FINAL', lotType: 'CONSIGNMENT', lotId: 9, hasFile: false }),
    ],
  });
  assert.deepEqual(closed, []);
});

test('calibration: no instrument / overdue / no certificate flags the order', () => {
  assert.equal(computeFlags(base({ instruments: [] }))[0].code, 'CALIBRATION');
  assert.equal(computeFlags(base({ instruments: [{ instrumentNo: 'G1', active: true, dueDate: '2026-11-30', hasCert: true }] }))[0].code, 'CALIBRATION');
  assert.equal(calibrationStatus({ dueDate: '2026-12-15', hasCert: true, active: true }, '2026-12-01'), 'DUE_SOON');
  assert.equal(calibrationStatus({ dueDate: '2026-12-15', hasCert: false, active: true }, '2026-12-01'), 'NO_CERT');
});

test('inspection call: blocked by order-level flags and lots holding a called mark, never by consignments', () => {
  const flags = computeFlags(
    base({ stockLots: [{ id: 1, label: 'S1', marks: ['A1'] }, { id: 2, label: 'S2', marks: ['Z9'] }], consignments: [{ id: 9, label: 'C9', marks: [] }] }),
  );
  assert.deepEqual(blockingFlagsForCall(flags, ['a1']).map((f) => f.lotLabel), ['S1']);
  assert.deepEqual(blockingFlagsForCall(flags, ['Q5']), []);
  const withCal = computeFlags(base({ instruments: [] }));
  assert.equal(blockingFlagsForCall(withCal, ['Q5']).length, 1);
  assert.equal(groupByLot(flags).length, 3);
});

test('coating mean skips blank readings', () => {
  assert.equal(coatingMean({ r1: '80', r2: '90', r3: '' }), 85);
  assert.equal(coatingMean({}), null);
});
