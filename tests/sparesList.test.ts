import { test } from 'node:test';
import assert from 'node:assert/strict';
import { commonSpares, isSpareLine, machineCost, moqDecision, type PurchaseLine } from '../src/lib/stores/sparesList';
import { itemKey } from '../src/lib/stores/storesMaster';

const L = (date: string, name: string, qty: number, vendor = 'V1', rate = 100): PurchaseLine => ({ src: 'TALLY', date, name, qty, uom: 'NOS', rate, amount: qty * rate, vendor });
const lim = { moqMonths: 1, reorderWeeks: 2, deviationPct: 20 };

test('spare lines: steel, zinc, fasteners and tax lines are left out', () => {
  assert.equal(isSpareLine('CUTTING WHEEL 14 INCH'), true);
  assert.equal(isSpareLine('MS ANGLE 50X50X6'), false);
  assert.equal(isSpareLine('ZINC INGOT'), false);
  assert.equal(isSpareLine('HEX BOLT M16'), false);
  assert.equal(isSpareLine('IGST'), false);
});

test('common spares: bought twice or more, joined to the master, MOQ by R82, reorder flag', () => {
  const lines = [L('2026-01-10', 'Cutting Wheel 14"', 50), L('2026-04-10', 'CUTTING WHEEL 14 INCH', 50, 'V2'), L('2026-05-01', 'Hydraulic oil 68', 20), L('2026-02-01', 'MS ANGLE 50X50X6', 900)];
  const master = [{ id: 7, itemKey: itemKey('Cutting Wheel 14"'), name: 'Cutting Wheel 14"', uom: 'NOS', category: 'CONSUMABLE', balance: 3, lastRate: 95 }];
  const rows = commonSpares(lines, master, [], { minBuys: 2, windowMonths: 30, avgMtPerMonth: 100, plannedMtPerMonth: 100, limits: lim });
  assert.equal(rows.length, 1);
  const r = rows[0];
  assert.equal(r.itemId, 7);
  assert.equal(r.buys, 2);
  assert.equal(r.qtyBought, 100);
  assert.equal(r.lastVendor, 'V2');
  assert.ok(r.formulaMoq && r.formulaMoq > 0);
  assert.equal(r.reorder, true);
  // A row saved on the list stays even when bought once / not at all.
  const kept = commonSpares([L('2026-05-01', 'Hydraulic oil 68', 20)], [{ id: 9, itemKey: itemKey('Hydraulic oil 68'), name: 'Hydraulic oil 68', uom: 'LTR', category: 'SPARE', balance: 5, lastRate: null }, ...master], [
    { itemId: 9, machineIds: [1], moq: 10, moqProposed: null, moqStatus: 'APPLIED', moqFormula: null, usedFor: null, confirmedAt: '2026-12-05', confirmedBy: 'Satya' },
    { itemId: 7, machineIds: [], moq: null, moqProposed: null, moqStatus: null, moqFormula: null, usedFor: null, confirmedAt: '2026-12-05', confirmedBy: 'Satya' },
  ], { minBuys: 2, windowMonths: 30, avgMtPerMonth: null, plannedMtPerMonth: null, limits: null });
  assert.deepEqual(kept.map((k) => k.itemId).sort(), [7, 9]);
  assert.equal(kept.find((k) => k.itemId === 9)?.moq, 10);
});

test('MOQ: within the deviation % applies, beyond it goes to Puja, Admin applies', () => {
  assert.equal(moqDecision(11, 10, lim, false), 'APPLY');
  assert.equal(moqDecision(13, 10, lim, false), 'PROPOSE');
  assert.equal(moqDecision(13, null, lim, false), 'PROPOSE');
  assert.equal(moqDecision(50, 10, lim, true), 'APPLY');
});

test('machine cost: direct issues, split over tagged machines, else not allocated', () => {
  const out = machineCost(
    [
      { itemId: 1, machineId: 5, qty: 2, rate: 100 },
      { itemId: 1, machineId: null, qty: 2, rate: 100 },
      { itemId: 2, machineId: null, qty: 1, rate: null },
    ],
    new Map([[1, [5, 6]]]),
    new Map([[2, 40]]),
  );
  const m5 = out.find((o) => o.machineId === 5)!;
  assert.equal(m5.rs, 300);
  assert.equal(out.find((o) => o.machineId === 6)!.split, 100);
  assert.equal(out.find((o) => o.machineId === null)!.rs, 40);
});
