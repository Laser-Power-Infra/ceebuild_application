import { test } from 'node:test';
import assert from 'node:assert/strict';
import { splitIndentLine, splitProblem, stockRowProblem, type SplitLineIn } from '../src/lib/planning/indentSplit';

// Backlog 3.10 (Puja 08-12-2026): split an indent line so only N bars are "From stock"; totals kept, never negative.
const line = (p: Partial<SplitLineIn> = {}): SplitLineIn => ({ bars: 42, bufferBars: 2, wtKg: 2486.792, orderedToKind: 'NOT_ORDERED', ...p });

test('split keeps the totals: bars, buffer and weight', () => {
  const l = line();
  for (const n of [1, 7, 20, 41]) {
    const r = splitIndentLine(l, n);
    assert.equal(r.whole, false);
    assert.equal(r.keep.bars + r.stock.bars, l.bars, `bars n=${n}`);
    assert.equal(r.keep.bufferBars + r.stock.bufferBars, l.bufferBars, `buffer n=${n}`);
    assert.ok(Math.abs(r.keep.wtKg! + r.stock.wtKg! - l.wtKg!) < 0.0005, `kg n=${n}`);
    assert.ok(r.keep.bars > 0 && r.stock.bars > 0 && r.keep.wtKg! > 0 && r.stock.wtKg! > 0);
    assert.equal(r.stock.orderedBars, n);
  }
});

test('weight is shared per bar (bar kg × (bars + buffer)), the stock part has no buffer', () => {
  // 44 bars of 56.518 kg (ISA 75x75x6 × 4690) = 2486.792 kg; 7 bars from stock = 395.626 kg
  const r = splitIndentLine(line(), 7);
  assert.equal(r.stock.wtKg, 395.626);
  assert.equal(r.keep.wtKg, 2091.166);
  assert.equal(r.keep.bars, 35);
  assert.equal(r.keep.bufferBars, 2);
  assert.equal(r.stock.bufferBars, 0);
});

test('all bars from stock = the line itself is set From stock (no new line)', () => {
  const r = splitIndentLine(line(), 42);
  assert.equal(r.whole, true);
  assert.equal(r.stock.bars, 42);
  assert.equal(r.stock.orderedBars, 42);
  assert.equal(r.keep, r.stock);
});

test('never negative, never more than the line, whole bars only', () => {
  assert.throws(() => splitIndentLine(line(), 43), /1 to 42/);
  assert.throws(() => splitIndentLine(line(), 0), /above 0/);
  assert.throws(() => splitIndentLine(line(), -3), /above 0/);
  assert.throws(() => splitIndentLine(line(), 2.5), /whole number/);
  assert.equal(splitProblem(line({ bars: 0 }), 1), 'The line has no bars.');
  // typed ordered bars (quote awaited) come down, never below 0
  const q = splitIndentLine(line({ orderedToKind: 'QUOTE_AWAITED', orderedBars: 5 }), 7);
  assert.equal(q.keep.orderedBars, 0);
  // no weight on the line = no weight on either part
  const w = splitIndentLine(line({ wtKg: null }), 3);
  assert.equal(w.keep.wtKg, null);
  assert.equal(w.stock.wtKg, null);
});

test('a line on a PO, already From stock or on a cancelled indent is never split', () => {
  assert.match(splitProblem(line({ orderedToKind: 'SUPPLIER', orderedToName: 'Aanchal', orderRef: 'R-PO-138' }), 3)!, /ordered to Aanchal \(PO R-PO-138\) – amend that PO first/);
  assert.match(splitProblem(line({ orderedToKind: 'LOCAL_PURCHASE', orderedToName: 'Avirup' }), 3)!, /ordered to Avirup/);
  assert.equal(splitProblem(line({ orderedToKind: 'STOCK' }), 3), 'The line is already From stock.');
  assert.equal(splitProblem(line({ indentStatus: 'CANCELLED' }), 3), 'The indent is cancelled.');
  assert.equal(splitProblem(line({ orderedToKind: 'HELD' }), 3), null);
});

test('stock row must be free, same section and the SAME bar length, with enough bars', () => {
  const l = { sectionKey: 'ISA75X75X6', barLengthMm: 4690 };
  const row = { id: 23, sectionKey: 'isa75x75x6', lengthMm: 4690, qty: 10, active: true, reservedIndentNo: null };
  assert.equal(stockRowProblem(l, row, 7), null);
  assert.match(stockRowProblem(l, { ...row, lengthMm: 6000 }, 7)!, /same bar length \(4690 mm\)/);
  assert.match(stockRowProblem(l, { ...row, sectionKey: 'FLAT75X6' }, 7)!, /another section/);
  assert.match(stockRowProblem(l, row, 11)!, /only 10 bar/);
  assert.match(stockRowProblem(l, { ...row, reservedIndentNo: 'IND-29-STOCK' }, 7)!, /already assigned/);
  assert.match(stockRowProblem(l, { ...row, held: true }, 7)!, /on hold/);
  assert.match(stockRowProblem(l, { ...row, active: false }, 7)!, /no longer in the store/);
});
