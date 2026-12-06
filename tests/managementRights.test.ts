import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hasAnyRole, isAdminRole } from '../src/lib/auth/session';
import { can } from '../src/lib/auth/permissions';
import { canDecide } from '../src/lib/controls/approvals';
import { ROLES } from '../src/lib/ui/hub';

// Puja 06-12-2026: Minmoy stays Admin; Puja's login is Management and holds every Admin right.
test('Management holds every Admin right; others do not', () => {
  assert.equal(isAdminRole('Management'), true);
  assert.equal(isAdminRole('Accounts+Management'), true);
  assert.equal(isAdminRole('Accounts'), false);
  assert.equal(hasAnyRole('Management', ['Admin']), true);
  assert.equal(hasAnyRole('Execution', ['Admin']), false);
  for (const cap of ['users.manage', 'settings.edit', 'setup.approve', 'purchase.approve', 'orders.cancel'] as const) {
    assert.equal(can('Management', cap), true, cap);
    assert.equal(can('User', cap), false, cap);
  }
  assert.equal(canDecide([], 'ANY', null, { id: 2, name: 'Puja Agarwal', role: 'Management' }).ok, true);
  assert.equal(canDecide([], 'ANY', null, { id: 3, name: 'Office', role: 'User' }).ok, false);
});

test('Management menu: management pages first, then every section, no admin section', () => {
  const s = ROLES.management.screens;
  assert.deepEqual(s.slice(0, 2), ['home', 'review']);
  for (const x of ['enquiry', 'order', 'purchase', 'receive', 'plan', 'quality', 'inspection', 'dispatch', 'money']) assert.ok(s.includes(x as never), x);
  assert.ok(!s.includes('masters' as never));
});
