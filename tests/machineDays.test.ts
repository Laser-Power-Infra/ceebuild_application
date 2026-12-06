import test from 'node:test';
import assert from 'node:assert/strict';
import { cellTone, machineDayCapacity, machineDays, nextWorkDays, sortItems, type DayItem, type DayMachine } from '../src/lib/planning/machineDays';

const base = { units: 1, ratePerHour: 0, rateUnit: 'cuts', shiftsPerDay: 1, hoursPerShift: 8, utilisationPct: 100, capacityQty: null, capacityUnit: null, operation: 'SHEARING' };

test('machine capacity per day: kg from the master, else rate, else the setting', () => {
  const kg = machineDayCapacity({ ...base, capacityQty: 500, capacityUnit: 'kg/hour', utilisationPct: 75, units: 2 }, 9999)!;
  assert.equal(kg.basis, 'KG');
  assert.equal(kg.perDay, 500 * 8 * 1 * 2 * 0.75);
  const shift = machineDayCapacity({ ...base, capacityQty: 3000, capacityUnit: 'kg/shift', shiftsPerDay: 2 }, null)!;
  assert.equal(shift.perDay, 6000);
  const rate = machineDayCapacity({ ...base, ratePerHour: 60, utilisationPct: 50, shiftsPerDay: 2 }, 5000)!;
  assert.deepEqual([rate.basis, rate.perDay, rate.unit, rate.source], ['PCS', 60 * 8 * 2 * 0.5, 'cuts', 'MACHINE_RATE']);
  const set = machineDayCapacity({ ...base }, 4000)!;
  assert.deepEqual([set.basis, set.perDay, set.source], ['KG', 4000, 'SETTING']);
  assert.equal(machineDayCapacity({ ...base }, null), null);
});

test('working days: day 1 = tomorrow, Sunday off', () => {
  // Saturday 05-12-2026 -> Mon 07 … Fri 11.
  assert.deepEqual(nextWorkDays('2026-12-05', 5, 6), ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11']);
  // Thursday 10-12 -> Fri, Sat, Mon, Tue, Wed.
  assert.deepEqual(nextWorkDays('2026-12-10', 5, 6), ['2026-12-11', '2026-12-12', '2026-12-14', '2026-12-15', '2026-12-16']);
  assert.deepEqual(nextWorkDays('2026-12-10', 2, 5), ['2026-12-11', '2026-12-14']);
});

const cutter = (id: number, perDay: number): DayMachine => ({ id, code: `C${id}`, name: `Cutter ${id}`, ops: ['SHEARING'], cap: { basis: 'KG', perDay, unit: 'kg', source: 'MACHINE_KG', why: '' } });
const puncher: DayMachine = { id: 9, code: 'P1', name: 'Punch', ops: ['PUNCHING'], cap: { basis: 'PCS', perDay: 100, unit: 'holes', source: 'MACHINE_RATE', why: '' } };
const days = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11'];

test('fills machine x day in priority order, overflow rolls to the next day, rest after 5 days', () => {
  const items: DayItem[] = [
    { orderId: 2, po: 'LOW', client: null, markNo: 'B1', priority: 3, due: null, unitKg: 10, stages: [{ op: 'SHEARING', pending: 300, ready: 300, perPiece: 1 }] },
    { orderId: 1, po: 'HIGH', client: 'Laser', markNo: 'A1', priority: 1, due: '2026-12-20', unitKg: 10, stages: [{ op: 'SHEARING', pending: 150, ready: 150, perPiece: 1 }] },
  ];
  const r = machineDays({ days, machines: [cutter(1, 1000)], items, stageLagDays: 1 });
  const m = r.machines[0];
  // Day 1: 100 pcs of HIGH (1000 kg); HIGH 50 + LOW 400 kg waiting.
  assert.equal(m.cells[0].load, 1000);
  assert.deepEqual(m.cells[0].orders.map((o) => o.po), ['HIGH']);
  assert.equal(m.cells[0].waiting, 500 + 3000);
  assert.equal(m.cells[0].pct, 450);
  assert.equal(cellTone(m.cells[0].pct), 'red');
  // Day 2: HIGH 50 pcs (500 kg) then LOW 50 pcs.
  assert.deepEqual(m.cells[1].orders.map((o) => [o.po, o.kg]), [['HIGH', 500], ['LOW', 500]]);
  // 4500 kg in all, 5000 kg capacity: done by day 5, nothing after.
  assert.equal(m.cells.reduce((s, c) => s + c.load, 0), 4500);
  assert.equal(m.after.load, 0);
  const big = machineDays({ days, machines: [cutter(1, 1000)], items: [{ ...items[0], stages: [{ op: 'SHEARING', pending: 700, ready: 700, perPiece: 1 }] }], stageLagDays: 1 });
  assert.equal(big.machines[0].after.kg, 2000);
  assert.equal(big.machines[0].after.days, 2);
  assert.equal(sortItems(items)[0].po, 'HIGH');
});

test('a stage waits for the previous stage; pieces already cut are ready on day 1', () => {
  const it: DayItem = {
    orderId: 1, po: 'A', client: null, markNo: 'M1', priority: 2, due: null, unitKg: 5,
    stages: [
      { op: 'SHEARING', pending: 100, ready: 100, perPiece: 1 },
      { op: 'PUNCHING', pending: 120, ready: 20, perPiece: 2 },
    ],
  };
  const r = machineDays({ days, machines: [cutter(1, 1000), puncher], items: [it], stageLagDays: 1 });
  const p = r.machines.find((m) => m.code === 'P1')!;
  // Day 1: only the 20 pieces cut before (40 holes); day 2: 50 of the 100 cut on day 1 (100 holes = capacity).
  assert.equal(p.cells[0].load, 40);
  assert.equal(p.cells[1].load, 100);
  assert.equal(p.cells[1].waiting, 100);
  assert.equal(p.cells[2].load, 100);
  assert.equal(p.cells.reduce((s, c) => s + c.pcs, 0), 120);
  // Same-day flow when the lag is 0.
  const same = machineDays({ days, machines: [cutter(1, 1000), puncher], items: [it], stageLagDays: 0 });
  assert.equal(same.machines.find((m) => m.code === 'P1')!.cells[0].load, 100);
});

test('stages with no machine are listed, not assessed; marks without weight on kg machines are listed', () => {
  const r = machineDays({
    days,
    machines: [cutter(1, 1000)],
    items: [
      { orderId: 1, po: 'A', client: null, markNo: 'M1', priority: 2, due: null, unitKg: 2, stages: [{ op: 'SHEARING', pending: 10, ready: 10, perPiece: 1 }, { op: 'BENDING', pending: 10, ready: 0, perPiece: 1 }] },
      { orderId: 2, po: 'B', client: null, markNo: 'M2', priority: 2, due: null, unitKg: null, stages: [{ op: 'SHEARING', pending: 10, ready: 10, perPiece: 1 }] },
    ],
    stageLagDays: 1,
  });
  assert.deepEqual(r.noCapacity.map((x) => [x.op, x.pcs, x.kg]), [['BENDING', 10, 20]]);
  assert.deepEqual(r.noWeight, [{ po: 'B', markNo: 'M2', op: 'SHEARING' }]);
  assert.equal(r.machines[0].cells[0].kg, 20);
});

test('two machines share an operation: the second takes the overflow', () => {
  const r = machineDays({ days, machines: [cutter(1, 1000), cutter(2, 500)], items: [{ orderId: 1, po: 'A', client: null, markNo: 'M', priority: 2, due: null, unitKg: 10, stages: [{ op: 'SHEARING', pending: 120, ready: 120, perPiece: 1 }] }], stageLagDays: 1 });
  assert.equal(r.machines[0].cells[0].load, 1000);
  assert.equal(r.machines[1].cells[0].load, 200);
  assert.equal(r.machines[1].cells[0].pct, 40);
  assert.equal(cellTone(90), 'amber');
  assert.equal(cellTone(85), 'none');
});
