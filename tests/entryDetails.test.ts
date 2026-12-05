import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkOther, checkSplit, cleanListFilters, contractorLabourDue, labourLabel, parseEntryHeader, parseLabour, resolveContractor, proposeSplit, rankCardLines, sourceFromBar, validationGate } from '../src/lib/planning/entryDetails';

// Production Entry details, split confirmation, manual "to be mapped" and Satya's card validation
// (Puja build guide 01-12-2026, messages 1-4).

const TODAY = '2026-12-02';

test('header: date defaults to today, no future, back-entry limit, shift A/B/C, source', () => {
  assert.deepEqual(parseEntryHeader({}, TODAY), { date: TODAY, shift: 'A', operatorName: null, materialSource: null, labourBy: null, contractorPartyId: null });
  const h = parseEntryHeader({ date: '2026-11-28', shift: 'b', operatorName: '  Ramesh   Das ', materialSource: 'old_stock' }, TODAY);
  assert.deepEqual(h, { date: '2026-11-28', shift: 'B', operatorName: 'Ramesh Das', materialSource: 'OLD_STOCK', labourBy: null, contractorPartyId: null });
  assert.throws(() => parseEntryHeader({ date: '2026-12-03' }, TODAY), /future/);
  assert.throws(() => parseEntryHeader({ date: '2026-08-01' }, TODAY), /days back/);
  assert.throws(() => parseEntryHeader({ shift: 'D' }, TODAY), /Shift/);
  assert.equal(parseEntryHeader({ materialSource: 'xyz' }, TODAY).materialSource, null);
});

test('material source from the bar of the plan line', () => {
  assert.equal(sourceFromBar('old stock'), 'OLD_STOCK');
  assert.equal(sourceFromBar('old stock (reserved IND-5-1)'), 'OLD_STOCK');
  assert.equal(sourceFromBar('offcut'), 'OLD_STOCK');
  assert.equal(sourceFromBar('reserved new bar'), 'NEW_BAR');
  assert.equal(sourceFromBar(null), null);
});

test('split: proposed in line order up to ready / balance, excess left; confirmed split must add up', () => {
  const lines = [
    { key: '1', markNo: 'A1', balance: 10, ready: null },
    { key: '2', markNo: 'B2', balance: 6, ready: null },
    { key: '3', markNo: 'C3', balance: 8, ready: 3 },
  ];
  assert.deepEqual(proposeSplit(12, lines), { alloc: [{ key: '1', pieces: 10 }, { key: '2', pieces: 2 }, { key: '3', pieces: 0 }], excess: 0 });
  assert.deepEqual(proposeSplit(25, lines).excess, 6);
  assert.equal(checkSplit(12, [{ key: '1', pieces: 6 }, { key: '2', pieces: 6 }], lines), null);
  assert.match(checkSplit(12, [{ key: '1', pieces: 6 }, { key: '2', pieces: 5 }], lines)!, /adds up to 11/);
  assert.match(checkSplit(12, [{ key: '9', pieces: 12 }], lines)!, /not of this cut length/);
  assert.match(checkSplit(12, [{ key: '1', pieces: -1 }, { key: '2', pieces: 13 }], lines)!, /whole numbers/);
  assert.match(checkSplit(0, [], lines)!, /above 0/);
});

test('Other / Manual – to be mapped: order needs mark + length, no order needs a remark', () => {
  assert.equal(checkOther({ orderId: 5, manualMarkNo: '4P-12', lengthMm: 1080, pieces: 20, remark: '' }), null);
  assert.match(checkOther({ orderId: 5, manualMarkNo: '', lengthMm: 1080, pieces: 20, remark: '' })!, /mark no/);
  assert.match(checkOther({ orderId: 5, manualMarkNo: 'X', lengthMm: null, pieces: 20, remark: '' })!, /cut length/);
  assert.match(checkOther({ orderId: null, manualMarkNo: null, lengthMm: null, pieces: 3, remark: '' })!, /remark/);
  assert.equal(checkOther({ orderId: null, manualMarkNo: null, lengthMm: null, pieces: 3, remark: 'trial cut' }), null);
  assert.match(checkOther({ orderId: 5, manualMarkNo: 'X', lengthMm: 100, pieces: 0, remark: '' })!, /Pieces/);
});

test('mapping candidates: same order + operation, mark / length / section ranked', () => {
  const lines = [
    { cardLineId: 1, orderId: 5, markNo: '4P-12', cutLengthMm: 1080, sectionKey: 'ISMC100', ops: ['CROPPING', 'PUNCHING'], balance: 10 },
    { cardLineId: 2, orderId: 5, markNo: '4P-13', cutLengthMm: 1080, sectionKey: 'ISMC100', ops: ['CROPPING'], balance: 4 },
    { cardLineId: 3, orderId: 6, markNo: '4P-12', cutLengthMm: 1080, sectionKey: 'ISMC100', ops: ['CROPPING'], balance: 9 },
    { cardLineId: 4, orderId: 5, markNo: '12', cutLengthMm: 300, sectionKey: 'ISA50', ops: ['PUNCHING'], balance: 9 },
  ];
  const r = rankCardLines({ orderId: 5, markNo: '12', lengthMm: 1080, sectionKey: 'ISMC100', operation: 'CROPPING' }, lines);
  assert.deepEqual(r.map((x) => x.cardLineId), [1, 2]);
  assert.match(r[0].why, /mark \(prefix\) \+ length/);
  // No mark typed: every line of the order with the operation.
  assert.deepEqual(rankCardLines({ orderId: 5, markNo: null, lengthMm: null, sectionKey: null, operation: 'PUNCHING' }, lines).map((x) => x.cardLineId).sort(), [1, 4]);
});

test('release gate: all cards validated, else Admin with a reason (override)', () => {
  const cards = [
    { cardNo: 'PC-261202-001', validatedAt: '2026-12-02T04:00:00Z' },
    { cardNo: 'PC-261202-002', validatedAt: null },
  ];
  assert.deepEqual(validationGate([cards[0]], 'Admin', null), { error: null, override: false, pending: [] });
  const g = validationGate(cards, 'Admin', '');
  assert.match(g.error!, /Not validated by Satya: PC-261202-002/);
  assert.match(g.error!, /override reason/);
  assert.deepEqual(validationGate(cards, 'Admin', 'Satya on leave, checked by Puja'), { error: null, override: true, pending: ['PC-261202-002'] });
  assert.ok(validationGate(cards, 'Production', 'any reason').error);
});

test('list filters: range defaults, from <= to, max 92 days, machine / order', () => {
  assert.deepEqual(cleanListFilters({}, TODAY), { from: TODAY, to: TODAY, machineId: null, orderId: null });
  assert.deepEqual(cleanListFilters({ from: '2026-12-01', to: '2026-11-01', machineId: '3', orderId: 'x' }, TODAY), { from: '2026-12-01', to: '2026-12-01', machineId: 3, orderId: null });
  assert.equal(cleanListFilters({ from: '2026-01-01', to: '2026-12-31' }, TODAY).to, '2026-04-02');
  assert.equal(cleanListFilters({ date: '2026-11-30' }, TODAY).from, '2026-11-30');
});

test('labour: in-house / contractor parsed, contractor only with CONTRACTOR (user 05-12-2026)', () => {
  assert.deepEqual(parseLabour({ labourBy: 'INHOUSE', contractorPartyId: 7 }), { labourBy: 'INHOUSE', contractorPartyId: null });
  assert.deepEqual(parseLabour({ labourBy: 'in-house' }), { labourBy: 'INHOUSE', contractorPartyId: null });
  assert.deepEqual(parseLabour({ labourBy: 'CONTRACTOR', contractorPartyId: '7' }), { labourBy: 'CONTRACTOR', contractorPartyId: 7 });
  assert.deepEqual(parseLabour({}), { labourBy: null, contractorPartyId: null });
  assert.equal(parseEntryHeader({ labourBy: 'CONTRACTOR' }, '2026-12-05').labourBy, 'CONTRACTOR');
});

test('labour: contractor resolved from the active fabrication contractors', () => {
  const one = [{ id: 3, name: 'Fab A' }];
  const two = [...one, { id: 4, name: 'Fab B' }];
  assert.equal(resolveContractor('INHOUSE', 3, two), null);
  assert.equal(resolveContractor(null, null, two), null);
  assert.equal(resolveContractor('CONTRACTOR', null, one), 3);
  assert.equal(resolveContractor('CONTRACTOR', 4, two), 4);
  assert.throws(() => resolveContractor('CONTRACTOR', null, two), /Choose the contractor/);
  assert.throws(() => resolveContractor('CONTRACTOR', 9, two), /not an active fabrication contractor/);
  assert.throws(() => resolveContractor('CONTRACTOR', null, []), /No active fabrication contractor/);
});

test('labour: contractor labour due unless in-house; labels', () => {
  assert.equal(contractorLabourDue('INHOUSE'), false);
  assert.equal(contractorLabourDue('CONTRACTOR'), true);
  assert.equal(contractorLabourDue(null), true);
  assert.equal(labourLabel('CONTRACTOR', 'Fab A'), 'Contractor labour – Fab A');
  assert.equal(labourLabel('INHOUSE'), 'In-house labour');
  assert.equal(labourLabel(null), 'Not stated');
});
