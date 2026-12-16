import { test } from 'node:test';
import assert from 'node:assert/strict';
import { barText, buyList, mergeSection } from '../src/lib/rm/mergedPlan';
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
