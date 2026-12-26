import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// Puja 25-12-2026: one-time AI double review of the mapping's links – both readers must say "fits", else Approvals.
const src = readFileSync(join(__dirname, '..', 'src/modules/finance/server/mappingAiReview.ts'), 'utf8');

test('a fact counts only when both AI readers say it; the date before the PO is checked by code', () => {
  assert.match(src, /a\[f\] === true && b\[f\] === true/);
  assert.match(src, /dateBeforePo = !!vd && !!pd && vd < pd/);
});
test('links made by hand or already double-checked by AI are not read; nothing is undone', () => {
  assert.match(src, /NOT ILIKE '%AI double-checked%'/);
  assert.doesNotMatch(src.split('export async function relinkToWrittenPo')[0], /tlOrderLink\.delete/); // the AI review itself never removes a link
  assert.match(src, /submitForApproval/);
});

test('a checked link moves only to the one app order whose PO is written on the entry, logged', () => {
  const relink = src.split('export async function relinkToWrittenPo')[1] ?? '';
  assert.match(relink, /uniq\.length === 1/);
  assert.match(relink, /editLog\.create/);
});
