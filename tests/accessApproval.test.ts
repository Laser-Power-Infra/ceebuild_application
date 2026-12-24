import test from 'node:test';
import assert from 'node:assert/strict';
import { isPendingRole, isReadOnlyRole, isRole, joinRoles } from '../src/lib/auth/session';
import { can, landingFor } from '../src/lib/auth/permissions';

// Access on approval (Puja 24-12-2026).
test('a new account is Pending: valid role, no right anywhere, lands on the waiting screen', () => {
  assert.ok(isRole('Pending'));
  assert.ok(isPendingRole('Pending'));
  assert.equal(landingFor('Pending'), '/access-pending');
  for (const cap of ['orders.view', 'billing.view', 'users.manage', 'purchase.view'] as const) assert.equal(can('Pending', cap as never), false, cap);
});
test('Pending is never combined with a role', () => {
  assert.equal(isRole('Pending+Purchase'), false);
});
test('ReadOnly is an add-on: valid only with a role, makes the login read-only', () => {
  assert.equal(isRole('ReadOnly'), false);
  assert.ok(isRole('Purchase+ReadOnly'));
  assert.ok(isReadOnlyRole('Purchase+ReadOnly'));
  assert.ok(isReadOnlyRole('Viewer'));
  assert.equal(isReadOnlyRole('Purchase'), false);
  assert.equal(isReadOnlyRole('User+Viewer'), false);
  assert.equal(joinRoles(['ReadOnly', 'Purchase']), 'Purchase+ReadOnly');
});
test('ReadOnly keeps the screens of its role', () => {
  assert.equal(can('Purchase+ReadOnly', 'purchase.view' as never), can('Purchase', 'purchase.view' as never));
  assert.notEqual(landingFor('Purchase+ReadOnly'), '/access-pending');
});
