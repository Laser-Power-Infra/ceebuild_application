import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  OLD_SHORT_TEXT, SHORT_LABEL, STEP3_CLOSE, STEP3_KEEP, STEP3_RELEASE, STEP3_WITHDRAW, SUPPLIED_LABEL, compareFigures, isSetUnit, labelDescription, lotBarsToFree, markBalance, markTotals, moveShares, multiplierFix,
  parseSplitInput, shortFromRecords, step3Action, step3Proposal, supplyPlan, type BomLine, type Step3In,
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

// ---------------------------------------------------------------- Step 3 apply (Puja 11-12-2026: "release the bars to free stock, withdraw the 4")
const BOTH = { release: true, withdraw: true };
const act = (r: Step3In, want = BOTH) => step3Action(r, want);

test('step 3 apply: only "release" / "withdraw" rows; keep for the short supply and close as complete untouched', () => {
  assert.equal(act({ kind: 'JOB', proposal: STEP3_KEEP }).action, 'SKIP');
  assert.match(act({ kind: 'LOT_SHARE', proposal: STEP3_KEEP }).why, /short supply – untouched/);
  assert.equal(act({ kind: 'STORE_ROW', proposal: STEP3_KEEP }).action, 'SKIP');
  assert.match(act({ kind: 'JOB', proposal: STEP3_CLOSE, pcsRecorded: 40 }).why, /close as complete/);
  assert.equal(act({ kind: 'STOCK_ASSIGN', proposal: 'Puja decides', status: 'PENDING' }).action, 'SKIP');
  // release rows
  assert.equal(act({ kind: 'JOB', proposal: STEP3_RELEASE, pcsRecorded: 0, barsPulled: 0, openJobCards: 0 }).action, 'RELEASE');
  assert.equal(act({ kind: 'CARD_LINE', proposal: STEP3_RELEASE, pcsRecorded: 0, planStatus: 'DRAFT', cardStatus: 'OPEN', cardEntries: 0 }).action, 'RELEASE');
  assert.equal(act({ kind: 'STORE_ROW', proposal: STEP3_RELEASE }).action, 'RELEASE');
  assert.equal(act({ kind: 'LOT_SHARE', proposal: STEP3_RELEASE }).action, 'RELEASE');
  // withdraw rows (pending only)
  assert.equal(act({ kind: 'ALLOCATION', proposal: STEP3_WITHDRAW, status: 'PENDING' }).action, 'WITHDRAW');
  assert.equal(act({ kind: 'STOCK_ASSIGN', proposal: STEP3_WITHDRAW, status: 'PENDING' }).action, 'WITHDRAW');
  assert.match(act({ kind: 'ALLOCATION', proposal: STEP3_WITHDRAW, status: 'APPROVED' }).why, /now approved/);
  assert.equal(act({ kind: 'JOB', proposal: STEP3_WITHDRAW }).action, 'SKIP');
  // only what step3= asks
  assert.match(act({ kind: 'ALLOCATION', proposal: STEP3_WITHDRAW, status: 'PENDING' }, { release: true, withdraw: false }).why, /withdraw not asked/);
  assert.match(act({ kind: 'JOB', proposal: STEP3_RELEASE }, { release: false, withdraw: true }).why, /release not asked/);
});

test('step 3 apply: a row cut / pulled since the report is skipped; started / released / entered never touched', () => {
  assert.match(act({ kind: 'JOB', proposal: STEP3_RELEASE, pcsRecorded: 5 }).why, /5 pcs recorded \/ 0 bar\(s\) pulled since the report/);
  assert.match(act({ kind: 'JOB', proposal: STEP3_RELEASE, pcsRecorded: 0, barsPulled: 2 }).why, /2 bar\(s\) pulled/);
  assert.equal(act({ kind: 'CARD_LINE', proposal: STEP3_RELEASE, pcsRecorded: 3, planStatus: 'DRAFT', cardStatus: 'OPEN' }).action, 'SKIP');
  assert.match(act({ kind: 'JOB', proposal: STEP3_RELEASE, openJobCards: 1 }).why, /job card\(s\) started/);
  assert.match(act({ kind: 'JOB', proposal: STEP3_RELEASE, released: true }).why, /already released/);
  assert.match(act({ kind: 'CARD_LINE', proposal: STEP3_RELEASE, planStatus: 'RELEASED', cardStatus: 'OPEN' }).why, /plan released – a released card is never touched/);
  assert.match(act({ kind: 'CARD_LINE', proposal: STEP3_RELEASE, planStatus: 'DRAFT', cardStatus: 'IN_PROGRESS' }).why, /card in_progress/);
  assert.match(act({ kind: 'CARD_LINE', proposal: STEP3_RELEASE, planStatus: 'DRAFT', cardStatus: 'OPEN', cardEntries: 4 }).why, /production entered/);
  assert.equal(act({ kind: 'ALLOCATION', proposal: STEP3_RELEASE, status: 'APPROVED' }).action, 'SKIP');
  assert.match(act({ kind: 'STORE_ROW', proposal: STEP3_RELEASE, approvedAlloc: 7 }).why, /approved stock allocation #7/);
});

test('step 3 apply on the list after run #109: 22 released, 4 withdrawn, 11 kept', () => {
  const rows: Step3In[] = [
    ...Array.from({ length: 12 }, (): Step3In => ({ kind: 'JOB', proposal: STEP3_RELEASE, pcsRecorded: 0, barsPulled: 0, openJobCards: 0 })),
    ...Array.from({ length: 10 }, (): Step3In => ({ kind: 'CARD_LINE', proposal: STEP3_RELEASE, pcsRecorded: 0, planStatus: 'DRAFT', cardStatus: 'OPEN', cardEntries: 0 })),
    ...Array.from({ length: 4 }, (): Step3In => ({ kind: 'ALLOCATION', proposal: STEP3_WITHDRAW, status: 'PENDING' })),
    ...Array.from({ length: 11 }, (_, i): Step3In => ({ kind: i % 2 ? 'LOT_SHARE' : 'JOB', proposal: STEP3_KEEP })),
  ];
  const n = (a: string) => rows.map((r) => act(r).action).filter((x) => x === a).length;
  assert.deepEqual([n('RELEASE'), n('WITHDRAW'), n('SKIP')], [22, 4, 11]);
});

test('lot bars leaving OZ26826-003', () => {
  const base = { share: 30, pulled: 5, lockedKept: 4, lockedReleased: 10, rowRelease: false, rowKeep: false, sectionNeed: 0 };
  assert.equal(lotBarsToFree(base).free, 10); // only what the released jobs locked
  assert.equal(lotBarsToFree({ ...base, rowRelease: true }).free, 21); // lot row released: share − pulled − kept
  assert.equal(lotBarsToFree({ ...base, share: 8, pulled: 0, lockedKept: 0 }).free, 8); // never more than the order holds
  assert.deepEqual(lotBarsToFree({ ...base, sectionNeed: 12 }), { free: 0, why: 'short supply open 12 pcs of this section – bars stay with OZ26826-003' });
  assert.equal(lotBarsToFree({ ...base, rowKeep: true, rowRelease: true }).free, 0);
  assert.equal(lotBarsToFree({ ...base, lockedReleased: 0 }).free, 0);
});

test('lot shares after the move (one row per order + Free, total kept)', () => {
  assert.deepEqual(moveShares([{ orderId: 9, bars: 50 }, { orderId: 29, bars: 34 }], 9, 20, [{ orderId: 29, bars: 12 }, { orderId: null, bars: 8 }]), [{ orderId: 9, bars: 30 }, { orderId: 29, bars: 46 }, { orderId: null, bars: 8 }]);
  assert.deepEqual(moveShares([{ orderId: 9, bars: 67 }, { orderId: 9, bars: 3 }], 9, 70, [{ orderId: null, bars: 70 }]), [{ orderId: null, bars: 70 }]);
  assert.equal(moveShares([{ orderId: 9, bars: 5 }], 9, 6, [{ orderId: null, bars: 6 }]), null); // order holds fewer
  assert.equal(moveShares([{ orderId: 9, bars: 10 }], 9, 6, [{ orderId: null, bars: 5 }]), null); // placement ≠ freed
});

test('step 3 short marks come from the supply records', () => {
  const marks = markTotals([line(1, 'A1', 1, 100), line(2, 'M1', 5, 100), line(3, 'K1', 2, 100), line(4, 'X1', 1, 100, 1, { outOfScope: true })], 100);
  assert.deepEqual(shortFromRecords(marks, new Map([['A1', 100], ['K1', 200]]), new Set(['M1'])), ['M1']);
  assert.deepEqual(shortFromRecords(marks, new Map([['A1', 100], ['K1', 150]]), new Set()), ['M1', 'K1']);
});

test('box: step3=release|withdraw', () => {
  const p = parseSplitInput('step3=release|withdraw; reason=Puja go 11-12-2026');
  assert.deepEqual([p.step3, p.reason, p.errors], [{ release: true, withdraw: true }, 'Puja go 11-12-2026', []]);
  assert.deepEqual(parseSplitInput('STEP3=withdraw').step3, { release: false, withdraw: true });
  assert.equal(parseSplitInput('').step3, null);
  assert.match(parseSplitInput('step3=release|close').errors.join(), /only release and \/ or withdraw/);
  assert.match(parseSplitInput('step3=').errors.join(), /names nothing/);
  assert.match(parseSplitInput('step3=release; short=M1|M2').errors.join(), /Step 3 only/);
});
