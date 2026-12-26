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
  assert.doesNotMatch(src, /tlOrderLink\.delete/);
  assert.match(src, /submitForApproval/);
});
