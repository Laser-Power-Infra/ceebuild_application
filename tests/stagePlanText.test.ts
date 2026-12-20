import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chunkMessages, cuttingPlanMessages, hourlyQuestion, stagePlanMessages, VALID_TODAY } from '../src/lib/factory/stagePlanText';
import { buildCuttingSheet } from '../src/lib/planning/cuttingSheet';

const sections = buildCuttingSheet([{ cardNo: 'PC-1', planNo: 'DP-1', planStatus: 'RELEASED', validated: true, cardDate: '2026-12-21', sectionKey: 'L50', sectionLabel: 'ISA 50x50x6', barLengthMm: 5240, barSource: null, barsPlanned: 10, pattern: [{ bars: 10, cuts: [1737, 1737, 1737] }], lines: [{ lineId: 1, order: 'WO-2', markNo: 'HT-025/910', cutLengthMm: 1737, planned: 30, cut: 0 }] }]);

test('every daily message carries the valid-for-today note', () => {
  const m = [...cuttingPlanMessages(sections, '2026-12-21', 'https://x/cutting-sheet'), ...stagePlanMessages([{ stage: 'Bending', lines: [] }], '2026-12-21')];
  assert.ok(m.length >= 2);
  for (const x of m) assert.ok(x.includes(VALID_TODAY));
  assert.match(m[0], /Cutting plan 21-12-2026/);
  assert.match(m[0], /WO-2 HT-025\/910 1737×30/);
  assert.match(m[1], /Nothing ready at this stage/);
});

test('long plans split under the WhatsApp limit, numbered', () => {
  const body = Array.from({ length: 400 }, (_, i) => `line ${i} ${'x'.repeat(40)}`);
  const parts = chunkMessages('*Head*', body);
  assert.ok(parts.length > 1);
  for (const p of parts) assert.ok(p.length <= 3800 && p.includes(VALID_TODAY));
  assert.match(parts[0], /\(1\/\d+\)/);
});

test('hourly question names the hour window and the bars', () => {
  const q = hourlyQuestion(11, sections, ['Bending']);
  assert.match(q, /10:00–11:00/);
  assert.match(q, /ISA 50x50x6 5240 mm/);
  assert.match(q, /Bending/);
});
