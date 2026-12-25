import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cardReadersDiffer, decideCard, doubleCutFails } from '../src/lib/ai/cardValidate';
import { checkCard } from '../src/lib/planning/cardCheck';

const ok = { ok: true, issues: [] };
const bad = { ok: false, issues: ['HT-014/R08: 160 pcs, BOM 80'] };

test('double cutting: Lanarsy HT-014/R08 of 24-12 cut on the old card, open again on the new one', () => {
  assert.deepEqual(doubleCutFails([{ tag: 'PO HT-014/R08', bomQty: 80, cutAll: 80, openBalance: 80 }]), ['PO HT-014/R08: 80 already cut + 80 still on open cards = 160, BOM 80 – 80 pcs would be cut twice']);
  // Part cut, the rest open = right; nothing open = nothing to cut twice; no BOM qty = not judged here.
  assert.deepEqual(doubleCutFails([{ tag: 'a', bomQty: 88, cutAll: 52, openBalance: 36 }, { tag: 'b', bomQty: 32, cutAll: 40, openBalance: 0 }, { tag: 'c', bomQty: null, cutAll: 9, openBalance: 9 }]), []);
});

test('two readers: both right = pass, one missing = never a pass, differ = the third decides', () => {
  assert.equal(decideCard(ok, ok, null).result, 'PASS');
  assert.equal(decideCard(ok, null, null).result, 'NO_READ');
  assert.equal(decideCard(null, null, ok).result, 'NO_READ');
  assert.equal(cardReadersDiffer(ok, bad), true);
  assert.equal(decideCard(ok, bad, null).result, 'FAIL');
  assert.equal(decideCard(ok, bad, ok).result, 'PASS');
  assert.equal(decideCard(ok, bad, bad).result, 'FAIL');
  assert.equal(decideCard(bad, bad, ok).result, 'FAIL');
  // "ok" with an issue written is not ok.
  assert.equal(decideCard({ ok: true, issues: ['x'] }, { ok: true, issues: ['x'] }, null).result, 'FAIL');
});

test('cut length within the approved drawing tolerance passes, above it fails', () => {
  const card = (cut: number) => ({ cardNo: 'PC-1', sectionKey: 'ISA50X50X6', barLengthMm: 4740, barsUsed: 1, pattern: [{ bars: 1, cuts: [cut, cut] }], lines: [{ id: 1, orderId: 2, poNumber: 'PO', markNo: 'M', cutLengthMm: cut, plannedPcs: 2, orderDead: null, tolPlusMm: 20, bom: { lengthMm: 2344, sectionKey: 'ISA50X50X6', totalQty: 2, hold: null }, plannedAllOpenCards: 2 }] });
  assert.deepEqual(checkCard(card(2358), 3, 2).fails, []);
  assert.equal(checkCard(card(2366), 3, 2).fails.length, 1);
});

test('wiring: only the job releases; no manual validate / release action; a rule fail never reaches the readers', () => {
  const src = (p: string) => readFileSync(p, 'utf8');
  const agents = src('src/modules/production/server/cardAgents.ts');
  assert.match(agents, /if \(!row && fails\.length\) \{[\s\S]*result: 'FAIL'[\s\S]*\} else if \(!row && left > 0\)/);
  assert.match(agents, /if \(!all\) continue;[\s\S]*releasePlan\(p\.id, AGENT\)/);
  assert.match(src('src/modules/production/server/dailyPlan.ts'), /c\.validatedBy !== CARD_CHECK_BY/);
  assert.doesNotMatch(src('src/app/actions/dailyPlan.ts') + src('src/app/actions/machineTypes.ts'), /releasePlan|validateCard|releaseSelected/);
  assert.match(src('src/modules/scheduler/server/jobs.ts'), /'card-double-check'/);
});
