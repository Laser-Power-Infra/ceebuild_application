import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  OLD_SHORT_TEXT, SHORT_LABEL, SUPPLIED_LABEL, compareFigures, isSetUnit, labelDescription, markBalance, markTotals, multiplierFix, parseSplitInput, step3Proposal, supplyPlan, type BomLine,
} from '../src/lib/orders/order9Split';

// OZ26826-003 BOM CPL0000108 Rev 3 (subset): A1 1/set, A3 3/set, B2 4/set, M1 5/set, M2 2/set, L1 KIT-2 3/set, K1 2/set.
const line = (id: number, mark: string, qtyPerSet: number, sets: number, unitWtKg: number | null = 1, extra: Partial<BomLine> = {}): BomLine => ({
  id, mark, qtyPerSet, sets, totalQty: qtyPerSet * sets, unitWtKg, totalWtKg: unitWtKg === null ? null : unitWtKg * qtyPerSet * sets, ...extra,
});

test('BOM multiplier: 133 / 165 sets -> 100 (qty = pcs per set × 100, kg = unit kg × qty)', () => {
  const rows = multiplierFix([line(1, 'A1', 1, 133, 15.912), line(2, 'M1', 5, 165, 5.122), line(3, 'B2', 4, 100, 6.606)], 100);
  assert.deepEqual(rows.map((r) => [r.mark, r.next.sets, r.next.totalQty, r.changed]), [['A1', 100, 100, true], ['M1', 100, 500, true], ['B2', 100, 400, false]]);
  assert.equal(rows[0].next.totalWtKg, 1591.2);
  assert.match(rows[0].note ?? '', /133-set multiplier/);
  // kg scaled when the unit kg is missing; a line without pcs per set is never changed
  const s = multiplierFix([{ id: 4, mark: 'MW', qtyPerSet: 1, sets: 133, totalQty: 133, unitWtKg: null, totalWtKg: 5266.8 }, { id: 5, mark: 'X', qtyPerSet: null, sets: 133, totalQty: 10, unitWtKg: null, totalWtKg: null }], 100);
  assert.equal(s[0].next.totalWtKg, 3960);
  assert.equal(s[1].changed, false);
});

test('33-set order: multiplier exactly 33', () => {
  const rows = multiplierFix([line(1, 'A1', 1, 100), line(2, 'M1', 5, 33)], 33);
  assert.deepEqual(rows.map((r) => [r.next.totalQty, r.changed]), [[33, true], [165, false]]);
});

test('100 sets: every mark but M1 / M2 recorded supplied; M1 / M2 open = 100 × pcs per set − recorded', () => {
  const lines = [line(1, 'A1', 1, 100), line(2, 'A3', 3, 100), line(3, 'M1', 5, 100), line(4, 'M2', 2, 100), line(5, 'L1 KIT-2', 3, 100), line(6, 'K1', 2, 100)];
  const marks = markTotals(lines, 100);
  const plan = supplyPlan(marks, ['M1', 'M2'], new Map([['A1', 40]]));
  const by = new Map(plan.map((p) => [p.mark, p]));
  assert.deepEqual([by.get('A1')!.kind, by.get('A1')!.toRecord, by.get('A1')!.openAfter], ['SUPPLIED', 60, 0]);
  assert.deepEqual([by.get('A3')!.toRecord, by.get('L1 KIT-2')!.toRecord, by.get('K1')!.toRecord], [300, 300, 200]);
  assert.deepEqual([by.get('M1')!.kind, by.get('M1')!.toRecord, by.get('M1')!.openAfter], ['SHORT_SUPPLY', 0, 500]);
  assert.deepEqual([by.get('M2')!.openAfter, by.get('M2')!.source], [200, null]);
  // re-run: nothing recorded twice
  const again = supplyPlan(marks, ['M1', 'M2'], new Map([['A1', 100], ['A3', 300], ['L1 KIT-2', 300], ['K1', 200]]));
  assert.equal(again.reduce((a, p) => a + p.toRecord, 0), 0);
  // Puja confirms 275 M1 went with the 100 sets: recorded, owed 225
  const typed = supplyPlan(marks, ['M1', 'M2'], new Map(), { M1: 275 });
  const m1 = typed.find((p) => p.mark === 'M1')!;
  assert.deepEqual([m1.toRecord, m1.openAfter, m1.source], [275, 225, 'PUJA_CONFIRMED']);
  assert.match(supplyPlan(marks, ['M1'], new Map(), { M1: 600 }).find((p) => p.mark === 'M1')!.error ?? '', /more than the 500 owed/);
  // hinge part kept short when Puja says so
  assert.equal(supplyPlan(marks, ['M1', 'M2', 'K1'], new Map()).find((p) => p.mark === 'K1')!.kind, 'SHORT_SUPPLY');
});

test('a mark over several BOM lines: pcs per set summed, kg per piece weighted', () => {
  const [g] = markTotals([line(1, 'G-1', 2, 133, 3.5), line(2, 'g-1 ', 1, 133, 6.36)], 100);
  assert.deepEqual([g.mark, g.qtyPerSet, g.bomQty, g.storedQty, g.unitWtKg], ['G-1', 3, 300, 399, 4.453]);
  assert.equal(markTotals([line(1, 'X', 1, 100, null, { totalWtKg: null })], 100)[0].unitWtKg, null);
});

test('out-of-scope lines are never recorded supplied', () => {
  const marks = markTotals([line(1, 'JB-1', 2, 100, 1, { outOfScope: true }), line(2, 'A1', 1, 100), line(3, 'A1', 1, 100, 1, { outOfScope: true })], 100);
  const plan = supplyPlan(marks, ['M1'], new Map());
  assert.deepEqual(plan.map((p) => [p.mark, p.toRecord]), [['A1', 100]]);
});

test('33-set netting: cut and approved allocations counted once, pending and planned after', () => {
  // A3: 33 × 3 = 99; 41 finished parts approved (also "From stock" cutting entries) + 10 cut on a card
  const a3 = markBalance({ bomQty: 99, supplied: 0, cut: 51, ready: 41, approvedAlloc: 41, pendingAlloc: 0, plannedNotCut: 30 });
  assert.deepEqual([a3.covered, a3.open, a3.inProcess, a3.toPlan], [51, 48, 10, 18]);
  // B2: 33 × 4 = 132; 40 pending (Puja to approve) – open stays, after pending 92
  const b2 = markBalance({ bomQty: 132, supplied: 0, cut: 0, ready: 0, approvedAlloc: 0, pendingAlloc: 40, plannedNotCut: 0 });
  assert.deepEqual([b2.open, b2.openAfterPending], [132, 92]);
  // order 9 G-1 after supply: 100 sets supplied, 114 pieces cut on the old 133-set jobs = surplus
  const g1 = markBalance({ bomQty: 300, supplied: 300, cut: 114, ready: 114, approvedAlloc: 0, pendingAlloc: 0, plannedNotCut: 0 });
  assert.deepEqual([g1.open, g1.over], [0, 114]);
});

test("Puja's ready figures vs data (loose mark names, mismatch reported)", () => {
  const rows = compareFigures({ A1: 20, B3: 39, 'L1 KIT-2': 49, Z9: 1 }, new Map([['A1', 20], ['B3', 38], ['A1-KIT', 49]]), ['A1', 'B3', 'L1 KIT-2', 'A1-KIT']);
  assert.deepEqual(rows.map((r) => [r.mark, r.match]), [['A1', true], ['B3', false], ['L1 KIT-2', false], ['Z9', false]]);
  assert.match(rows[1].note, /MISMATCH – data 38, Puja 39/);
  assert.match(rows[2].note, /no ready piece assigned/);
  assert.match(rows[3].note, /not on the BOM/);
});

test('step 3 proposals (list only)', () => {
  assert.equal(step3Proposal({ markSupplied: true, pcsRecorded: 0 }), 'release bars to free stock');
  assert.equal(step3Proposal({ markSupplied: true, pcsRecorded: 42 }), 'close as complete');
  assert.equal(step3Proposal({ markSupplied: true, pcsRecorded: 0, barsPulled: 2 }), 'close as complete');
  assert.equal(step3Proposal({ markSupplied: true, pcsRecorded: 0, pending: true }), 'withdraw (pending – Puja decides)');
  assert.equal(step3Proposal({ markSupplied: false, pcsRecorded: 10 }), 'keep for the short supply');
});

test('box input', () => {
  assert.deepEqual(parseSplitInput('').short, ['M1', 'M2']);
  const p = parseSplitInput('short=M1|M2|K1; supplied.M1=275; M2supplied=110; reason=Rangia store list 24-11');
  assert.deepEqual([p.short, p.supplied, p.reason, p.errors], [['M1', 'M2', 'K1'], { M1: 275, M2: 110 }, 'Rangia store list 24-11', []]);
  assert.match(parseSplitInput('supplied.M1=275').errors.join(), /without reason/);
  assert.match(parseSplitInput('supplied.A1=10; reason=x').errors.join(), /only for a short-supply mark/);
  assert.match(parseSplitInput('M1supplied=2.5; reason=x').errors.join(), /not a whole number/);
  assert.match(parseSplitInput('foo=1').errors.join(), /unknown input/);
});

test('BOM text labels and set units', () => {
  assert.equal(labelDescription(`Mesh clamp strip – ${OLD_SHORT_TEXT}`, SHORT_LABEL), `Mesh clamp strip – ${SHORT_LABEL}`);
  assert.equal(labelDescription(`Hinge plate – ${OLD_SHORT_TEXT}`, SUPPLIED_LABEL), `Hinge plate – ${SUPPLIED_LABEL}`);
  assert.equal(labelDescription(`Mesh clamp strip – ${SHORT_LABEL}`, SHORT_LABEL), `Mesh clamp strip – ${SHORT_LABEL}`);
  assert.equal(labelDescription(null, SHORT_LABEL), SHORT_LABEL);
  assert.ok(isSetUnit('SETS') && isSetUnit('Set') && isSetUnit('sets.') && !isSetUnit('NOS') && !isSetUnit(null));
});
