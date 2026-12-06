import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildNeeds, inferInstrumentType, instrumentSpecValues, needProblems, needsSummary, requiredSpecText, specCheck, type NeedMasterRow } from '../src/lib/factory/instrumentNeeds';
import type { SpecField } from '../src/lib/factory/instruments';

// Fix 22 (Puja 06-12-2026): required instruments from the QA check lines + post-galvanising tests.
const lines = [
  { code: 'CUT_LEN', label: 'Cut length vs drawing', unit: 'mm', form: 'STAGE', stage: 'CUTTING' },
  { code: 'HOLE_DIA', label: 'Hole diameter', unit: 'mm', form: 'STAGE', stage: 'DRILLING' },
  { code: 'GALV_EACH', label: 'Coating thickness - each reading', unit: 'µm', form: 'GALVANIZING', stage: null },
  { code: 'NEW_KGM', label: 'New mass check', unit: 'kg/m', form: 'RM_INCOMING', stage: null },
  { code: 'OFF', label: 'Switched off', unit: 'mm', form: 'STAGE', stage: null, active: false },
];
const m = (code: string, type: string, checks: string, specs: Record<string, string> = {}, source: NeedMasterRow['source'] = 'CHECK_LINE'): NeedMasterRow => ({ code, label: code, instrumentType: type, checkCodes: checks.split(','), source, requiredSpecs: specs, requiredText: null, sortOrder: 0, active: true });

test('needs come from the master, plus an inferred row for an unmapped check line', () => {
  const needs = buildNeeds(lines, [m('TAPE', 'TAPE', 'CUT_LEN', { rangeM: '10' }), m('VERNIER', 'VERNIER', 'HOLE_DIA', { leastCountMm: '0.02' }), m('COATING', 'DFT_GAUGE', 'GALV_EACH', { rangeMicron: '1000' }, 'POST_GALV'), m('PREECE', 'PREECE_KIT', 'PREECE', { tempRangeC: '50' }, 'POST_GALV'), m('GONE', 'TAPE', 'OFF')]);
  assert.deepEqual(needs.map((n) => n.code), ['COATING', 'PREECE', 'TAPE', 'VERNIER', 'AUTO_WEIGH_SCALE']);
  const auto = needs.find((n) => n.code === 'AUTO_WEIGH_SCALE')!;
  assert.equal(auto.specToSet, true);
  assert.deepEqual(auto.checkCodes, ['NEW_KGM']);
  assert.deepEqual(needs.find((n) => n.code === 'PREECE')!.checks, ['Preece test (uniformity of coating)']);
});

test('instrument type inferred from the unit / stage', () => {
  assert.equal(inferInstrumentType({ code: 'X', unit: 'µm', stage: null, form: 'GALVANIZING' }), 'DFT_GAUGE');
  assert.equal(inferInstrumentType({ code: 'WELD_FILLET', unit: 'mm', stage: 'WELDING', form: 'STAGE' }), 'WELD_GAUGE');
  assert.equal(inferInstrumentType({ code: 'CUT_LEN', unit: 'mm', stage: 'CUTTING', form: 'STAGE' }), 'TAPE');
  assert.equal(inferInstrumentType({ code: 'HOLE_DIA', unit: 'mm', stage: 'DRILLING', form: 'STAGE' }), 'VERNIER');
});

const VERNIER: SpecField[] = [
  { key: 'rangeMm', label: 'Range', unit: 'mm', rule: 'MIN' },
  { key: 'leastCountMm', label: 'Least count', unit: 'mm', rule: 'MAX' },
];

test('instrument spec vs required: range at least, least count at most; register text used as fallback', () => {
  assert.deepEqual(instrumentSpecValues(VERNIER, { specs: {}, rangeText: '0-150 mm', leastCount: '0.02 mm' }), { rangeMm: '150', leastCountMm: '0.02' });
  assert.equal(specCheck(VERNIER, { rangeMm: '300', leastCountMm: '0.02' }, { specs: {}, rangeText: '0-150 mm', leastCount: '0.02' }).status, 'MISMATCH');
  assert.equal(specCheck(VERNIER, { rangeMm: '300', leastCountMm: '0.02' }, { specs: { rangeMm: '300' }, rangeText: null, leastCount: '0.01' }).status, 'OK');
  assert.equal(requiredSpecText(VERNIER, { rangeMm: '300', leastCountMm: '0.02' }, null), 'Range ≥ 300 mm · Least count ≤ 0.02 mm');
});

test('To arrange: missing, not matching (until Puja approves), new instrument awaiting Puja, calibration overdue', () => {
  const ok = { approvalStatus: 'APPROVED', active: true, triggerState: 'OK' as const };
  assert.equal(needProblems({ availability: 'TO_CHECK', instrument: null, specStatus: null, specApproval: null, specToSet: false }).length, 1);
  assert.match(needProblems({ availability: 'NOT_AVAILABLE', instrument: null, specStatus: null, specApproval: null, specToSet: false })[0], /to arrange/);
  assert.deepEqual(needProblems({ availability: 'AVAILABLE', instrument: ok, specStatus: 'OK', specApproval: null, specToSet: false }), []);
  assert.match(needProblems({ availability: 'AVAILABLE', instrument: ok, specStatus: 'MISMATCH', specApproval: 'PENDING', specToSet: false })[0], /awaiting Puja/);
  assert.deepEqual(needProblems({ availability: 'AVAILABLE', instrument: ok, specStatus: 'MISMATCH', specApproval: 'APPROVED', specToSet: false }), []);
  assert.match(needProblems({ availability: 'AVAILABLE', instrument: { ...ok, approvalStatus: 'PENDING' }, specStatus: 'OK', specApproval: null, specToSet: false })[0], /awaiting Puja/);
  assert.match(needProblems({ availability: 'AVAILABLE', instrument: { ...ok, triggerState: 'OVERDUE' }, specStatus: 'OK', specApproval: null, specToSet: false })[0], /overdue/);
  assert.deepEqual(needsSummary([{ problems: [] }, { problems: ['x'] }]), { required: 2, arranged: 1, toArrange: 1 });
});
