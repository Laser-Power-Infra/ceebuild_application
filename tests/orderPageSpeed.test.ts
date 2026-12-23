import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

const read = (p: string) => readFileSync(p, 'utf8');

test('order page: loading screen on the click, slow boxes never hold the order back (Puja 23-12-2026)', () => {
  assert.ok(existsSync('src/app/(ops)/orders/[id]/loading.tsx'));
  const page = read('src/app/(ops)/orders/[id]/page.tsx');
  const body = page.slice(page.indexOf('export default async function Page('));
  for (const slow of ['orderCompletionView(', 'getOrderProfit(', 'orderStageProgress(', 'orderExecuted(']) {
    assert.ok(page.includes(slow), slow);
    assert.ok(!body.includes(slow), `${slow} must stay behind its own Suspense`);
  }
  assert.match(page, /<div className="cb" data-no-autotab>/);
  assert.ok((page.match(/<Suspense /g) ?? []).length >= 3);
});

test('forecast run is shared only by the order page view; snapshot and inform checks read live', () => {
  const s = read('src/modules/cockpit/server/completionHistory.ts');
  assert.equal((s.match(/forecastLotsShared\(today\)/g) ?? []).length, 1);
  assert.ok((s.match(/forecastLotsLive\(today\)/g) ?? []).length >= 4);
});
