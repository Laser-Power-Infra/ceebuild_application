import test from 'node:test';
import assert from 'node:assert/strict';
import {
  bestMarkPriority,
  buildMarkPriorityMap,
  callMarks,
  compareMarkPriority,
  markPriorityAt,
  markPriorityBadge,
  parseMarkPriority,
  parsePriorityStage,
  priorityStageKey,
  sortByMarkPriority,
  stagePriorityLabel,
} from '../src/lib/planning/markPriority';
import { setRoundSequence, sortOpen, type OpenLine } from '../src/lib/planning/dailyPlan';
import { machineDays, sortItems, type DayItem, type DayMachine } from '../src/lib/planning/machineDays';

// Mark-level, stage-wise priority (backlog 3.9, Puja 09-12-2026): marks offered in an inspection call (Lanarsy PO 112,
// first offer) get priority 1; a stage priority applies at that stage only; the order priority is the next tie-breaker.

test('stage keys: cutting covers cropping / shearing; empty = all stages; unknown refused', () => {
  assert.equal(priorityStageKey('CROPPING'), 'CUTTING');
  assert.equal(priorityStageKey('shearing'), 'CUTTING');
  assert.equal(priorityStageKey(''), null);
  assert.equal(priorityStageKey('ALL'), null);
  assert.equal(parsePriorityStage('Bending'), 'BENDING');
  assert.equal(parsePriorityStage(null), null);
  // 10-12-2026: the stages after fabrication take a priority too (galvanising OUT, inspection call, packing, dispatch).
  assert.equal(parsePriorityStage('Galvanising'), 'GALVANISING');
  assert.equal(parsePriorityStage('galv out'), 'GALVANISING');
  assert.equal(parsePriorityStage('inspection call'), 'INSPECTION');
  assert.equal(parsePriorityStage('PACKING'), 'PACKING');
  assert.equal(parsePriorityStage('despatch'), 'DISPATCH');
  assert.equal(parsePriorityStage('marking'), 'NUMBERING');
  assert.throws(() => parsePriorityStage('PAINTING'));
  assert.equal(stagePriorityLabel(null), 'All stages');
  assert.equal(stagePriorityLabel('NUMBERING'), 'Marking / numbering');
});

test('priority values: 1..5, P1 accepted, empty / 0 = clear', () => {
  assert.equal(parseMarkPriority('1'), 1);
  assert.equal(parseMarkPriority('P2'), 2);
  assert.equal(parseMarkPriority(''), null);
  assert.equal(parseMarkPriority('0'), null);
  assert.throws(() => parseMarkPriority('6'));
  assert.throws(() => parseMarkPriority('1.5'));
  assert.equal(markPriorityBadge(1), 'P1');
  assert.equal(markPriorityBadge(null), null);
});

test('stage priority beats the all-stages one; marks matched trimmed / any case', () => {
  const map = buildMarkPriorityMap([
    { orderId: 112, markNo: 'sc-1', stage: null, priority: 1 },
    { orderId: 112, markNo: 'CL-12 ', stage: 'BENDING', priority: 2 },
    { orderId: 112, markNo: 'SC-1', stage: 'WELDING', priority: 3 },
  ]);
  assert.equal(markPriorityAt(map, 112, 'SC-1', 'SHEARING'), 1);
  assert.equal(markPriorityAt(map, 112, ' sc-1 ', 'WELDING'), 3);
  assert.equal(markPriorityAt(map, 112, 'SC-1'), 1);
  assert.equal(markPriorityAt(map, 112, 'CL-12', 'BENDING'), 2);
  assert.equal(markPriorityAt(map, 112, 'CL-12', 'CROPPING'), null);
  assert.equal(markPriorityAt(map, 113, 'SC-1', 'CROPPING'), null);
  assert.equal(bestMarkPriority(map, 112, 'CL-12'), 2);
  assert.equal(markPriorityAt(null, 112, 'SC-1'), null);
});

test('sorting: P1 first, no priority last, the given order kept otherwise', () => {
  assert.ok(compareMarkPriority(1, null) < 0);
  assert.equal(compareMarkPriority(null, null), 0);
  const items = [
    { k: 'a', p: null },
    { k: 'b', p: 2 },
    { k: 'c', p: null },
    { k: 'd', p: 1 },
    { k: 'e', p: 1 },
  ];
  assert.deepEqual(sortByMarkPriority(items, (x) => x.p).map((x) => x.k), ['d', 'e', 'b', 'a', 'c']);
});

test('marks of an inspection call: de-duplicated, blanks dropped', () => {
  assert.deepEqual(callMarks([{ markNo: 'SC-1' }, { markNo: 'sc-1 ' }, { markNo: null }, { markNo: ' ' }, { markNo: 'CL-12' }]), ['SC-1', 'CL-12']);
});

const line = (o: Partial<OpenLine> & { key: string; orderId: number; markNo: string }): OpenLine => ({ poNumber: `PO${o.orderId}`, lengthMm: 1000, open: 2, reservedRank: 2, priority: 2, deliveryDue: null, planDate: null, partCode: null, ...o });

test('daily plan: mark priority before the order priority, reserved bars still first', () => {
  const lines = [
    line({ key: '1', orderId: 1, markNo: 'A', priority: 1 }),
    line({ key: '2', orderId: 2, markNo: 'B', priority: 3, markPriority: 1 }),
    line({ key: '3', orderId: 3, markNo: 'C', priority: 2, reservedRank: 0 }),
  ];
  assert.deepEqual(sortOpen(lines).map((l) => l.key), ['3', '2', '1']);
});

test('set rounds: P1 marks of an order are cut before its other marks', () => {
  const lines = sortOpen([
    line({ key: '1', orderId: 1, markNo: 'A', qtyPerSet: 1, open: 2 }),
    line({ key: '2', orderId: 1, markNo: 'B', qtyPerSet: 1, open: 2, markPriority: 1 }),
  ]);
  assert.deepEqual(setRoundSequence(lines).map((p) => p.markNo), ['B', 'B', 'A', 'A']);
});

const cutter: DayMachine = { id: 1, code: 'C1', name: 'Cutter', ops: ['SHEARING'], cap: { basis: 'PCS', perDay: 100, unit: 'cuts', source: 'MACHINE_RATE', why: '' } };
const days = ['2026-12-10', '2026-12-11'];

test('machine plan: a P1 mark takes the machine first, before a High order', () => {
  const items: DayItem[] = [
    { orderId: 1, po: 'HIGH', client: null, markNo: 'A1', priority: 1, due: '2026-12-15', unitKg: 1, stages: [{ op: 'SHEARING', pending: 100, ready: 100, perPiece: 1 }] },
    { orderId: 2, po: 'LANARSY', client: null, markNo: 'SC-1', priority: 2, markPriority: 1, due: null, unitKg: 1, stages: [{ op: 'SHEARING', pending: 100, ready: 100, perPiece: 1, markPriority: 1 }] },
  ];
  assert.equal(sortItems(items)[0].po, 'LANARSY');
  const r = machineDays({ days, machines: [cutter], items, stageLagDays: 0 });
  assert.deepEqual(r.machines[0].cells[0].orders.map((o) => o.po), ['LANARSY']);
  assert.deepEqual(r.machines[0].cells[1].orders.map((o) => o.po), ['HIGH']);
});

test('machine plan: a stage-only priority moves that stage, not the item', () => {
  const items: DayItem[] = [
    { orderId: 1, po: 'HIGH', client: null, markNo: 'A1', priority: 1, due: null, unitKg: 1, stages: [{ op: 'SHEARING', pending: 100, ready: 100, perPiece: 1 }] },
    { orderId: 2, po: 'NORMAL', client: null, markNo: 'B1', priority: 2, due: null, unitKg: 1, stages: [{ op: 'SHEARING', pending: 100, ready: 100, perPiece: 1, markPriority: 1 }] },
  ];
  // No item-level mark priority: plan order stays HIGH first …
  assert.equal(sortItems(items)[0].po, 'HIGH');
  // … but B1's cutting has P1 there, so it takes the cutter first on day 1.
  const r = machineDays({ days, machines: [cutter], items, stageLagDays: 0 });
  assert.deepEqual(r.machines[0].cells[0].orders.map((o) => o.po), ['NORMAL']);
});
