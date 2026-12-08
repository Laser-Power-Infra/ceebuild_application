import test from 'node:test';
import assert from 'node:assert/strict';
import { boardFilter, boardType, filterRows, groupRows, isPoAwaited, isShortSupply, mapKey, mappedMachine, openAtStage, typeLoadPct, typeTiles, unmappedSections, type TypeLine } from '../src/lib/factory/machineTypeBoard';

const line = (o: Partial<TypeLine>): TypeLine => ({
  type: 'CROPPING', cardId: 1, cardNo: 'PC-261210-001', planId: 1, planNo: 'DP-1', planStatus: 'DRAFT', cardDate: '2026-12-10', validated: false,
  orderId: 9, po: 'OZ26826-003', client: 'Laser', sectionKey: 'FL75X6', sectionLabel: 'Flat 75x6', markNo: 'M1', pcsOpen: 10, machineCode: 'CR-1', shortSupply: false, ...o,
});

test('badges: PO awaited and short supply', () => {
  assert.equal(isPoAwaited('PO AWAITED – ADV-33SETS'), true);
  assert.equal(isPoAwaited(' po awaited-1'), true);
  assert.equal(isPoAwaited('OZ26826-003'), false);
  assert.equal(isShortSupply('Clamp – Added later – short supply (not yet supplied)'), true);
  assert.equal(isShortSupply('Short-supply'), true);
  assert.equal(isShortSupply(null), false);
});

test('URL values: type and filter', () => {
  assert.equal(boardType('cropping'), 'CROPPING');
  assert.equal(boardType('other'), null);
  assert.equal(boardType('x'), null);
  assert.equal(boardFilter('short'), 'short');
  assert.equal(boardFilter('nope'), 'all');
});

test('open pcs at a stage: cutting counts both cut operations', () => {
  const made = new Map([['SHEARING', 3], ['CROPPING', 2], ['PUNCHING', 4]]);
  assert.equal(openAtStage(10, 'CROPPING', made), 5);
  assert.equal(openAtStage(10, 'PUNCHING', made), 6);
  assert.equal(openAtStage(3, 'PUNCHING', made), 0);
});

test('rows: one per type + card + order, marks and pcs added, badges, filters', () => {
  const rows = groupRows([
    line({ markNo: 'M1', pcsOpen: 10 }),
    line({ markNo: 'M2', pcsOpen: 5, shortSupply: true }),
    line({ orderId: 10, po: 'PO AWAITED – ADV-33SETS', markNo: 'M1', pcsOpen: 7 }),
    line({ type: 'PUNCHING', markNo: 'M1', pcsOpen: 10 }),
  ]);
  assert.equal(rows.length, 3);
  const a = rows.find((r) => r.type === 'CROPPING' && r.orderId === 9)!;
  assert.deepEqual([a.marks, a.pcsOpen, a.shortSupply, a.poAwaited], [['M1', 'M2'], 15, true, false]);
  assert.equal(filterRows(rows, 'awaited').length, 1);
  assert.equal(filterRows(rows, 'short').length, 1);
  const tiles = typeTiles(['PUNCHING', 'CROPPING', 'WELDING'], new Map([['CROPPING', 2], ['PUNCHING', 1]]), rows, new Map([['CROPPING', 120]]));
  assert.deepEqual(tiles.map((t) => [t.type, t.machines, t.orders, t.pcsOpen, t.loadPct]), [
    ['CROPPING', 2, 2, 22, 120],
    ['PUNCHING', 1, 1, 10, null],
    ['WELDING', 0, 0, 0, null],
  ]);
});

test('load next days: mean of machines (planned + left after) ÷ capacity', () => {
  const m = (load: number[], cap: number, after = 0) => ({ cells: load.map((l) => ({ load: l, cap })), after: { load: after } });
  assert.equal(typeLoadPct([m([100, 100, 100, 100, 100], 100)]), 100);
  assert.equal(typeLoadPct([m([100, 100, 100, 100, 100], 100, 250), m([0, 0, 0, 0, 0], 100)]), 75);
  assert.equal(typeLoadPct([m([5], 0)]), null);
  assert.equal(typeLoadPct([]), null);
});

test('section -> machine: unmapped list and the default machine on a card', () => {
  const map = new Map([[mapKey('fl75x6', 'cropping'), 3]]);
  const machines = [{ id: 3, operation: 'CROPPING', code: 'CR-2' }, { id: 4, operation: 'PUNCHING', code: 'PU-1' }];
  assert.equal(mappedMachine('FL75X6', 'CROPPING', map, machines)?.code, 'CR-2');
  assert.equal(mappedMachine('FL75X6', 'PUNCHING', map, machines), null);
  // A mapping to a machine that no longer does the stage is not used.
  assert.equal(mappedMachine('FL75X6', 'CROPPING', map, [{ id: 3, operation: 'SHEARING', code: 'SH-1' }]), null);
  const un = unmappedSections(
    [
      { sectionKey: 'FL75X6', ops: ['CROPPING', 'PUNCHING', 'THREADING'], pcs: 40 },
      { sectionKey: 'ISA50X50X5', ops: ['SHEARING'], pcs: 10 },
      { sectionKey: 'fl75x6', ops: ['CROPPING'], pcs: 0 },
    ],
    new Set(map.keys()),
    new Set(['CROPPING', 'PUNCHING', 'SHEARING']),
  );
  assert.deepEqual(un, [
    { sectionKey: 'FL75X6', missing: ['PUNCHING'], pcs: 40 },
    { sectionKey: 'ISA50X50X5', missing: ['SHEARING'], pcs: 10 },
  ]);
});
