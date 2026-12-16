import { test } from 'node:test';
import assert from 'node:assert/strict';
import { barText, buyList, clubShares, mergeSection, onSupplierLengths } from '../src/lib/rm/mergedPlan';
import type { BarPattern, CutSettings } from '../src/lib/planning/cutting';

const st: CutSettings = { stdBarMm: 6000, maxCustomMm: 6000, endAllowanceMm: 0, kerfMm: 3, tolPlusMm: 20, bufferPct: 0, minOffcutMm: 300, customMinBars: 5, nestPlusMm: 20 };
const info = { label: 'ISMC 125x65', kgPerM: 13.1, maxBarMm: null };
const bar = (cut: number, n: number, count: number): BarPattern => ({ sectionKey: 'ISMC125X65', sectionLabel: 'ISMC 125x65', barLengthMm: 6000, lineType: 'STANDARD', cuts: Array.from({ length: n }, () => ({ markNo: `M${cut}`, lengthMm: cut })), count, offcutMm: 6000 - cut * n });
const part = (indentNo: string, patterns: BarPattern[]) => ({ indentNo, sectionKey: 'ISMC125X65', sectionLabel: 'ISMC 125x65', kgPerM: 13.1, patterns });

test("Puja's example: 4 m of one order and 2 m of another come from one 6 m bar, each cut keeps its indent", () => {
  const s = mergeSection([part('IND-10-3', [bar(4000, 1, 3)]), part('IND-9-1', [bar(1900, 3, 1)])], info, st);
  assert.equal(s.beforeBars, 4);
  assert.equal(s.afterBars, 3);
  assert.equal(s.merged, true);
  assert.deepEqual(buyList(s), [{ lengthMm: 6000, bars: 3 }]);
  assert.match(barText(s.bars[0]), /IND-10-3 M4000 4000 \+ IND-9-1 M1900 1900/);
  const cut = (no: string) => s.bars.reduce((t, b) => t + b.count * b.cuts.filter((c) => c.indentNo === no).length, 0);
  assert.deepEqual([cut('IND-10-3'), cut('IND-9-1')], [3, 3]);
});
test('nothing to gain: the separate plans are kept', () => {
  const s = mergeSection([part('IND-1-1', [bar(6000, 1, 2)]), part('IND-2-1', [bar(6000, 1, 1)])], info, st);
  assert.equal(s.merged, false);
  assert.equal(s.savedKg, 0);
  assert.equal(s.afterBars, 3);
});

test('clubbed: every bar is bought once, every piece is kept, only the needed bars are shared', () => {
  const s = mergeSection([part('IND-10-3', [bar(4000, 1, 3), bar(2990, 2, 10)]), part('IND-9-1', [bar(1900, 3, 1), bar(2990, 2, 7)])], info, st);
  const sh = clubShares(s);
  assert.equal(sh.reduce((t, x) => t + x.lines.reduce((a, l) => a + l.bars, 0), 0), s.afterBars);
  const pcs = (no: string) => sh.find((x) => x.indentNo === no)!;
  const own = (no: string) => pcs(no).patterns.reduce((t, p) => t + p.count * p.cuts.length, 0) + pcs(no).fromOthers.reduce((t, f) => t + f.pcs, 0);
  assert.deepEqual([own('IND-10-3'), own('IND-9-1')], [23, 17]);
  assert.equal(s.bars.filter((b) => new Set(b.cuts.map((c) => c.indentNo)).size > 1).reduce((t, b) => t + b.count, 0), 3);
  assert.deepEqual(pcs('IND-9-1').fromOthers, [{ homeIndent: 'IND-10-3', markNo: 'M1900', lengthMm: 1900, pcs: 3 }]);
});
test("a section on the supplier's stock lengths is recognised", () => {
  assert.equal(onSupplierLengths(["Flat 50x6: planned on the supplier's available lengths 6100 mm (max 1435 bars), 5900 mm."], 'FLAT 50x6'), true);
  assert.equal(onSupplierLengths(["Flat 50x6: planned on the supplier's available lengths 6100 mm."], 'Flat 50x8'), false);
});
