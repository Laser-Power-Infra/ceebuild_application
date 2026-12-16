import test from 'node:test';
import assert from 'node:assert/strict';
import { nestOnSupplierLengths, parseSupplierLengths, replanSection } from '../src/lib/rm/supplierLengths';
import { planIndent, type PlanPiece } from '../src/lib/planning/cutting';

const S = 'FLAT50X6';
const P = (markNo: string, lengthMm: number, qty: number, sectionKey = S): PlanPiece => ({ markNo, sectionKey, lengthMm, qty });
// KESCo N926Y-00023, BOM Rev 2 of 15-12-2026 less the pieces already cut.
const PIECES = [P('1-FCH-1', 3000, 2357), P('3-FCH-1', 3000, 359), P('1-FCH-2', 1940, 785), P('3-FCH-2', 2000, 119), P('1-FCH-3', 1000, 785), P('3-FCH-3', 900, 120), P('3-FTB-1', 1044, 80), P('1-FH-1', 130, 1048), P('3-FH-1', 130, 240), P('1-FLP-2', 100, 262), P('3-FLP-2', 100, 40), P('1-FLP-1', 20, 261), P('3-FLP-1', 20, 39)];
const LEN = [{ lengthMm: 6100, maxBars: 1435 }, { lengthMm: 5900, maxBars: null }];

test('every piece is cut, no bar overfilled, the 6100 limit kept, waste small', () => {
  const { bars, unplaced } = nestOnSupplierLengths(PIECES, LEN, 3);
  assert.equal(unplaced.length, 0);
  for (const p of PIECES) assert.equal(bars.reduce((a, b) => a + b.cuts.filter((c) => c.markNo === p.markNo && c.lengthMm === p.lengthMm).length, 0), p.qty, p.markNo);
  for (const b of bars) {
    const need = b.cuts.reduce((a, c) => a + c.lengthMm, 0) + (b.cuts.length - 1) * 3;
    assert.ok(need <= b.lengthMm, `${need} on ${b.lengthMm}`);
    assert.equal(need, b.usedMm);
  }
  const n = (l: number) => bars.filter((b) => b.lengthMm === l).length;
  assert.ok(n(6100) <= 1435);
  const mm = bars.reduce((a, b) => a + b.lengthMm, 0);
  const net = PIECES.reduce((a, p) => a + p.lengthMm * p.qty, 0);
  console.log(`# 6100 × ${n(6100)}, 5900 × ${n(5900)}, waste ${((1 - net / mm) * 100).toFixed(2)} %`);
  assert.ok(1 - net / mm < 0.025);
});

test('a piece longer than every length is reported, never dropped', () => {
  assert.deepEqual(nestOnSupplierLengths([P('X', 6500, 2)], LEN, 3).unplaced, [P('X', 6500, 2)]);
});

test('only the named section is re-planned; totals add up', () => {
  const pcs = [...PIECES, P('1-FCA-1', 2800, 2096, 'ISA40X40X5'), P('3-FCA-1', 2800, 200, 'ISA40X40X5')];
  const sections = { [S]: { label: 'Flat 50x6', kgPerM: 2.36, maxBarMm: null }, ISA40X40X5: { label: 'ISA 40x40x5', kgPerM: 3, maxBarMm: null } };
  const set = { stdBarMm: 6000, maxCustomMm: 6000, endAllowanceMm: 0, kerfMm: 3, tolPlusMm: 20, bufferPct: 0, minOffcutMm: 300, customMinBars: 5, customMinMetres: 100, nestPlusMm: 20 };
  const base = planIndent(pcs, sections, set, 'MIXED');
  const { plan } = replanSection(base, pcs, S, sections[S], LEN, 3);
  assert.deepEqual(plan.lines.filter((l) => l.sectionKey === 'ISA40X40X5'), base.lines.filter((l) => l.sectionKey === 'ISA40X40X5'));
  assert.equal(plan.lines.find((l) => l.sectionKey === 'ISA40X40X5')!.bars, 1148);
  assert.deepEqual(plan.lines.filter((l) => l.sectionKey === S).map((l) => l.barLengthMm), [6100, 5900]);
  assert.equal(plan.totals.bars, plan.lines.reduce((a, l) => a + l.bars, 0));
  assert.ok(Math.abs(plan.totals.wtKg - plan.lines.reduce((a, l) => a + l.wtKg, 0)) < 0.01);
});

test('reads sections with limited and open lengths, refuses what it cannot read', () => {
    const m = parseSupplierLengths('Flat 50x6 @ 6100 x 1435 | Flat 50x6 @ 5900');
    assert.deepEqual(m.get('Flat 50x6'), [{ lengthMm: 6100, maxBars: 1435 }, { lengthMm: 5900, maxBars: null }]);
    assert.throws(() => parseSupplierLengths('Flat 50x6 6100'));
});
