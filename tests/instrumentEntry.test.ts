import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bulkDuplicateNos, bulkRowProblem, calibrationChanged, instrumentCounts, instrumentTags } from '../src/lib/factory/instruments';
import { computeFlags, type FlagInput } from '../src/lib/qa/flags';
import { payloadProblem, requestSummary } from '../src/lib/approvalRequests';

const base = { calibrationDate: '2026-01-10', dueDate: '2027-01-09', agency: 'NABL Lab', certKey: 'qa-records/a.pdf', certValues: { range: '150' } };

test('instruments: calibration change detected (date, due, agency, new certificate, values); other edits are not', () => {
  assert.equal(calibrationChanged(base, { ...base }), false);
  assert.equal(calibrationChanged(base, { ...base, certKey: null }), false, 'no new upload = old certificate stays');
  assert.equal(calibrationChanged(base, { ...base, calibrationDate: '2026-12-05' }), true);
  assert.equal(calibrationChanged(base, { ...base, dueDate: '2027-12-04' }), true);
  assert.equal(calibrationChanged(base, { ...base, certKey: 'qa-records/b.pdf' }), true);
  assert.equal(calibrationChanged(base, { ...base, certValues: { range: '200' } }), true);
});

test('instruments: tags and QC counts (active / awaiting approval / calibration due)', () => {
  const rows = [
    { active: true, approvalStatus: 'APPROVED', triggerState: 'OK' as const },
    { active: true, approvalStatus: 'APPROVED', triggerState: 'DUE_SOON' as const },
    { active: true, approvalStatus: 'APPROVED', triggerState: 'OVERDUE' as const, calibrationPending: true },
    { active: false, approvalStatus: 'PENDING', triggerState: 'NO_DATE' as const },
    { active: false, approvalStatus: 'REJECTED', triggerState: 'OK' as const },
  ];
  assert.deepEqual(instrumentTags(rows[2]), ['ACTIVE', 'DUE', 'EXPIRED', 'PENDING']);
  assert.deepEqual(instrumentTags(rows[3]), ['PENDING'], 'a pending instrument is not active and not "due"');
  assert.deepEqual(instrumentCounts(rows), { active: 3, pending: 2, due: 2 });
});

test('instruments: bulk rows – blank skipped, name and ID required, duplicate ID nos. found', () => {
  assert.equal(bulkRowProblem({ name: ' ', instrumentNo: '' }), 'BLANK');
  assert.match(String(bulkRowProblem({ name: 'Vernier', instrumentNo: '' })), /ID/);
  assert.match(String(bulkRowProblem({ name: '', instrumentNo: 'VC-01' })), /name/);
  assert.equal(bulkRowProblem({ name: 'Vernier', instrumentNo: 'VC-01' }), null);
  assert.deepEqual(bulkDuplicateNos([{ instrumentNo: 'vc-01' }, { instrumentNo: 'VC-01 ' }, { instrumentNo: 'DFT-1' }, { instrumentNo: '' }]), ['VC-01']);
});

test('instruments: calibration request payload and summary', () => {
  assert.equal(payloadProblem('INSTRUMENT_CALIBRATION', { instrumentId: 3, calibrationDate: '2026-12-05', dueDate: '2027-12-04' }, null), null, 'no order needed');
  assert.match(String(payloadProblem('INSTRUMENT_CALIBRATION', { instrumentId: 3, calibrationDate: '2026-12-05' }, null)), /due/);
  assert.match(requestSummary('INSTRUMENT_CALIBRATION', { instrumentNo: 'DFT-1', name: 'Coating gauge', calibrationDate: '2026-12-05', dueDate: '2027-12-04' }), /DFT-1 Coating gauge: calibrated 2026-12-05, due 2027-12-04/);
});

test('F-09 flag clears by itself once an approved instrument with a certificate and a future due date is active', () => {
  const input = (instruments: FlagInput['instruments']): FlagInput => ({ hasQap: true, rmLots: [], stockLots: [], fabLots: [], galvLots: [], consignments: [], hasBoughtOuts: false, records: [], instruments, today: '2026-12-06' });
  const cal = (f: ReturnType<typeof computeFlags>) => f.some((x) => x.code === 'CALIBRATION');
  assert.equal(cal(computeFlags(input([]))), true, 'no instrument = flag');
  // Pending (not approved) = inactive -> still flagged.
  assert.equal(cal(computeFlags(input([{ instrumentNo: 'VC-01', active: false, dueDate: '2027-12-01', hasCert: true }]))), true);
  // Approved (active) without the certificate file -> still flagged.
  assert.equal(cal(computeFlags(input([{ instrumentNo: 'VC-01', active: true, dueDate: '2027-12-01', hasCert: false }]))), true);
  assert.equal(cal(computeFlags(input([{ instrumentNo: 'VC-01', active: true, dueDate: '2027-12-01', hasCert: true }]))), false);
  // One overdue active instrument keeps the flag for every order.
  assert.equal(cal(computeFlags(input([{ instrumentNo: 'VC-01', active: true, dueDate: '2027-12-01', hasCert: true }, { instrumentNo: 'DFT-1', active: true, dueDate: '2026-11-30', hasCert: true }]))), true);
});
