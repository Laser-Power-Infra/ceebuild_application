import { test } from 'node:test';
import assert from 'node:assert/strict';
import { barsLeft, barTypeOf, buildCuttingSheet, patternText } from '../src/lib/planning/cuttingSheet';

const card = (over: Partial<Parameters<typeof buildCuttingSheet>[0][number]> = {}) => ({
  cardNo: 'PC-1', planNo: 'DP-1', planStatus: 'DRAFT', validated: false, cardDate: '2026-12-17', sectionKey: 'L50X50X6', sectionLabel: 'ISA 50x50x6',
  barLengthMm: 5240, barSource: null, barsPlanned: 10, pattern: [{ bars: 10, cuts: [1737, 1737, 1737] }],
  lines: [{ lineId: 1, order: 'WO-2', markNo: 'HT-025/910', cutLengthMm: 1737, planned: 30, cut: 12 }], ...over,
});

test('balance, bars left and grouping by section → bar → card', () => {
  const s = buildCuttingSheet([card(), card({ cardNo: 'PC-2', barSource: 'OLD_STOCK', barLengthMm: 6000 }), card({ cardNo: 'PC-3', planStatus: 'RELEASED' })]);
  assert.equal(s.length, 1);
  assert.equal(s[0].bars.length, 2);
  assert.equal(s[0].bars[0].barType, 'Offcut / old stock');
  const nb = s[0].bars[1];
  assert.equal(nb.cards.length, 2);
  assert.equal(nb.cards[0].lines[0].balance, 18);
  assert.equal(nb.cards[0].barsLeft, 6);
  assert.equal(nb.cards.find((c) => c.cardNo === 'PC-3')!.approved, true);
  assert.equal(s[0].balancePcs, 54);
});

test('fully cut lines and cards drop out', () => {
  const s = buildCuttingSheet([card({ lines: [{ lineId: 1, order: 'WO-2', markNo: 'X', cutLengthMm: 1737, planned: 30, cut: 30 }] })]);
  assert.equal(s.length, 0);
});

test('helpers', () => {
  assert.equal(patternText([{ bars: 2, cuts: [1737, 740] }, { bars: 0, cuts: [1] }]), '2 × (1737+740)');
  assert.equal(patternText([{ bars: 6, cuts: [2344, 2344] }, { bars: 3, cuts: [1737, 1737] }, { bars: 32, cuts: [2344, 2344] }]), '38 × (2344+2344) · 3 × (1737+1737)');
  assert.equal(barsLeft(0, 10, 5), 0);
  assert.equal(barsLeft(58, 208, 1), 1);
  assert.equal(barTypeOf('old stock / reserved bar'), 'Offcut / old stock');
  assert.equal(barTypeOf(null), 'New bar');
});
