import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkOutsideCut, receiptSample, type CutCheckLine, type OutsideCutCheckIn } from '../src/lib/qa/outsideCutCheck';

// Backlog 3.10 (Puja 08-12-2026): outside-cut pieces pass 4.1 by a receipt check (mark, pcs, kg, dimension sample).
// QA check line CUT_LEN as seeded: 1 per 10, ±2 mm.
const CUT_LEN: CutCheckLine = { sampling: 'N_PER_M', sampleN: 1, sampleM: 10, tolMinus: 2, tolPlus: 2 };
const base = (p: Partial<OutsideCutCheckIn> = {}): OutsideCutCheckIn => ({ markNo: 'A1-KIT', pcs: 17, kg: 40.2, samplePcs: 2, dimensionOk: true, line: CUT_LEN, bomOpen: 17, unitWtKg: 2.36, wtTolPct: 2, ...p });

test('sample as per the QAP check line', () => {
  assert.equal(receiptSample(17, CUT_LEN), 2);
  assert.equal(receiptSample(10, CUT_LEN), 1);
  assert.equal(receiptSample(5, { ...CUT_LEN, sampling: 'ALL' }), 5);
  assert.equal(receiptSample(5, { ...CUT_LEN, sampling: 'PER_LOT', sampleN: 3 }), 3);
  assert.equal(receiptSample(5, null), 1);
  assert.equal(receiptSample(0, CUT_LEN), 0);
});

test('a good receipt passes 4.1', () => {
  const r = checkOutsideCut(base());
  assert.deepEqual(r.problems, []);
  assert.deepEqual(r.fails, []);
  assert.equal(r.pass, true);
  assert.equal(r.requiredSample, 2);
  assert.equal(r.stdKg, 40.12);
  assert.deepEqual(r.flags, []);
});

test('refused: sample short of the QAP, more pieces than the BOM balance, missing kg', () => {
  assert.match(checkOutsideCut(base({ samplePcs: 1 })).problems[0], /measure at least 2 pc\(s\) of 17/);
  assert.match(checkOutsideCut(base({ bomOpen: 10 })).problems[0], /Only 10 pc\(s\) of mark A1-KIT/);
  assert.match(checkOutsideCut(base({ bomOpen: 0 })).problems[0], /BOM balance 0/);
  assert.match(checkOutsideCut(base({ kg: 0 })).problems[0], /weight received/);
  assert.match(checkOutsideCut(base({ samplePcs: 18 })).problems[0], /cannot be more than the 17 received/);
  assert.equal(checkOutsideCut(base({ pcs: 0 })).pass, false);
});

test('dimension not OK or outside the QAP tolerance = kept, not passed', () => {
  const a = checkOutsideCut(base({ dimensionOk: false }));
  assert.equal(a.pass, false);
  assert.deepEqual(a.problems, []);
  assert.match(a.fails[0], /Dimension check not OK/);
  assert.match(checkOutsideCut(base({ minDevMm: -3 })).fails[0], /−2 mm/);
  assert.match(checkOutsideCut(base({ maxDevMm: 2.5 })).fails[0], /\+2 mm/);
  assert.equal(checkOutsideCut(base({ minDevMm: -2, maxDevMm: 2 })).pass, true);
});

test('weight far from the BOM standard is a flag, never a refusal', () => {
  const r = checkOutsideCut(base({ kg: 44 }));
  assert.equal(r.pass, true);
  assert.match(r.flags[0], /\+9\.7 % from the BOM standard 40\.12 kg \(limit 2 %\)/);
});
