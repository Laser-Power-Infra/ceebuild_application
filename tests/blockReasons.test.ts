import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixHref } from '../src/lib/ui/fixHref';

test('fixHref: link only when the login can open the fix page', () => {
  assert.equal(fixHref('Admin', '/approvals'), '/approvals');
  assert.equal(fixHref('Production', '/factory/rm-inward?tab=receipts'), '/factory/rm-inward?tab=receipts');
  assert.equal(fixHref('Production', '/admin/exec-settings'), null);
});

import { stageHrefOfOp } from '../src/lib/factory/stageEntry';
test('stageHrefOfOp: previous stage link from op key or label', () => {
  assert.equal(stageHrefOfOp('PUNCHING'), '/receive?home=production&stage=hole');
  assert.equal(stageHrefOfOp('Cutting'), '/receive?home=production&stage=cut');
  assert.equal(stageHrefOfOp('Galvanising'), '/receive?home=production');
});
