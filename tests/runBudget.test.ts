import { test } from 'node:test';
import assert from 'node:assert/strict';
import { costUsd, maxOutputTokens, parseJsonAnswer, RunBudget } from '../src/lib/ai/runBudget';
import { mergeCaptures, normaliseCapture, takeoffBom } from '../src/lib/drawingCapture/capture';

const WORST = { inUsdPerM: 5, outUsdPerM: 25 };

test('max_tokens keeps input + output under the USD 1 cap at the worst price', () => {
  const out = maxOutputTokens(40_000, 0, 1, WORST);
  assert.ok(out > 6000);
  assert.ok(costUsd(40_000, out, WORST) <= 1);
});

test('a file too big for the cap is refused before any call', () => {
  assert.equal(maxOutputTokens(200_000, 0, 1, WORST), 0);
});

test('earlier parts of the same run count', () => {
  const b = new RunBudget(1);
  b.add(0.6);
  const out = maxOutputTokens(20_000, b.spentUsd, b.capUsd, WORST);
  assert.ok(b.spentUsd + costUsd(20_000, out, WORST) <= 1);
});

test('parses JSON inside fences', () => {
  assert.deepEqual(parseJsonAnswer('```json\n{"a":1}\n```'), { a: 1 });
});

test('page parts merge, printed marks / holes / bought-out kept', () => {
  const part = (members: unknown[]) => normaliseCapture({ header: {}, productType: {}, gtp: [], dimensions: [], members, remarks: [] });
  const a = part([{ mark: '4P-5', name: 'Main column', section: 'ISMC 200', confidence: 0.9 }]);
  const b = part([
    { mark: '4P-5', name: 'Main column', section: 'ISMC 200', lengthMm: 6914, qtyPerSet: 2, confidence: 0.95, holes: [{ diaMm: 18, nos: 2, positionMm: 50, face: 'WEB', purpose: 'M16 bolt' }], page: 2 },
    { mark: 'BO-15', name: 'Bolt M16 x 50', section: 'M16', qtyPerSet: 8, confidence: 0.9 },
  ]);
  const m = mergeCaptures([
    { capture: a, firstPage: 1 },
    { capture: b, firstPage: 11 },
  ]);
  assert.equal(m.members.length, 2);
  const col = m.members.find((x) => x.mark === '4P-5')!;
  assert.equal(col.lengthMm, 6914);
  assert.equal(col.page, 12);
  const bom = takeoffBom(m, 4, () => 22.1);
  assert.deepEqual(bom.lines.map((l) => l.mark), ['4P-5', 'BO-15']);
  assert.equal(bom.lines[0].holes?.[0].diaMm, 18);
  assert.equal(bom.lines[1].category, 'BOUGHT_OUT');
});
