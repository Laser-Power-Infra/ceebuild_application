import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allocationForStage, allStagesChanges, cardJobSummary, jobLabel, labourDiffers, labourPrefill, parseJobTo, resolveJobAllocation, type StageJob } from '../src/lib/planning/jobAllocation';

// Job allocation per production card stage (Puja 07-12-2026).

const C = [{ id: 7, name: 'Ramesh Fabricators' }];
const C2 = [...C, { id: 9, name: 'Sk. Works' }];

test('parseJobTo: in-house / contractor / clear, anything else refused', () => {
  assert.equal(parseJobTo('inhouse'), 'INHOUSE');
  assert.equal(parseJobTo('In-house'), 'INHOUSE');
  assert.equal(parseJobTo('CONTRACTOR'), 'CONTRACTOR');
  assert.equal(parseJobTo(''), null);
  assert.equal(parseJobTo('none'), null);
  assert.throws(() => parseJobTo('outside'), /In-house or Contractor/);
});

test('resolveJobAllocation: in-house has no contractor, contractor checked / only one taken', () => {
  assert.deepEqual(resolveJobAllocation('INHOUSE', 7, C), { to: 'INHOUSE', contractorPartyId: null });
  assert.deepEqual(resolveJobAllocation('CONTRACTOR', null, C), { to: 'CONTRACTOR', contractorPartyId: 7 });
  assert.deepEqual(resolveJobAllocation('CONTRACTOR', 9, C2), { to: 'CONTRACTOR', contractorPartyId: 9 });
  assert.throws(() => resolveJobAllocation('CONTRACTOR', null, C2), /Choose the contractor/);
  assert.throws(() => resolveJobAllocation('CONTRACTOR', 3, C2), /not an active/);
  assert.throws(() => resolveJobAllocation('CONTRACTOR', null, []), /No active fabrication contractor/);
  assert.equal(resolveJobAllocation(null, null, C), null);
});

const stages: StageJob[] = [
  { opId: 1, operation: 'CROPPING', job: { to: 'INHOUSE', contractorPartyId: null } },
  { opId: 2, operation: 'PUNCHING', job: { to: 'CONTRACTOR', contractorPartyId: 7, contractorName: 'Ramesh Fabricators' } },
  { opId: 3, operation: 'NUMBERING', job: null },
];

test('allocation per stage and labels', () => {
  assert.equal(jobLabel(allocationForStage(stages, 'cropping')), 'In-house');
  assert.equal(jobLabel(allocationForStage(stages, 'PUNCHING')), 'Contractor – Ramesh Fabricators');
  assert.equal(allocationForStage(stages, 'NUMBERING'), null);
  assert.equal(allocationForStage(stages, 'WELDING'), null);
  assert.equal(jobLabel(null), 'not set');
});

test('all stages: only the stages that change', () => {
  assert.deepEqual(allStagesChanges(stages, { to: 'INHOUSE', contractorPartyId: null }).map((s) => s.opId), [2, 3]);
  assert.deepEqual(allStagesChanges(stages, { to: 'CONTRACTOR', contractorPartyId: 7 }).map((s) => s.opId), [1, 3]);
  assert.deepEqual(allStagesChanges(stages, null).map((s) => s.opId), [1, 2]);
});

test('card summary: not set / partly / all the same', () => {
  assert.equal(cardJobSummary(stages).text, 'Job to: 2/3 stages set');
  assert.equal(cardJobSummary(stages.map((s) => ({ ...s, job: null }))).text, 'Job to: not set');
  const all = cardJobSummary(stages.map((s) => ({ ...s, job: { to: 'INHOUSE' as const, contractorPartyId: null } })));
  assert.equal(all.text, 'Job to: In-house (all stages)');
  assert.equal(all.set, 3);
});

test('LabourPicker pre-fill from the allocation', () => {
  assert.deepEqual(labourPrefill(stages[0].job), { labourBy: 'INHOUSE', contractorPartyId: '' });
  assert.deepEqual(labourPrefill(stages[1].job), { labourBy: 'CONTRACTOR', contractorPartyId: '7' });
  assert.equal(labourPrefill(null), null);
});

test('entry vs allocation: note only when it differs', () => {
  assert.equal(labourDiffers(stages[0].job, { labourBy: 'INHOUSE', contractorPartyId: null }), null);
  assert.equal(labourDiffers(null, { labourBy: 'CONTRACTOR', contractorPartyId: 7 }), null);
  assert.equal(labourDiffers(stages[0].job, { labourBy: null, contractorPartyId: null }), null);
  assert.equal(labourDiffers(stages[1].job, { labourBy: 'CONTRACTOR', contractorPartyId: 7 }), null);
  assert.equal(
    labourDiffers(stages[0].job, { labourBy: 'CONTRACTOR', contractorPartyId: 7, contractorName: 'Ramesh Fabricators' }),
    'Done by differs from card allocation (card: In-house, entry: Contractor – Ramesh Fabricators)',
  );
  assert.equal(labourDiffers(stages[1].job, { labourBy: 'INHOUSE', contractorPartyId: null }), 'Done by differs from card allocation (card: Contractor – Ramesh Fabricators, entry: In-house)');
  assert.match(labourDiffers(stages[1].job, { labourBy: 'CONTRACTOR', contractorPartyId: 9, contractorName: 'Sk. Works' }) ?? '', /entry: Contractor – Sk\. Works/);
});
