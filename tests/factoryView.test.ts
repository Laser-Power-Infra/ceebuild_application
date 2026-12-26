import test from 'node:test';
import assert from 'node:assert/strict';
import { can, CAPABILITIES, homeForRole, isFactoryLogin, type Capability } from '../src/lib/auth/permissions';
import { pageInRoleMenu } from '../src/lib/ui/menuAccess';

test('Factory (view only): factory pages, no right to change anything (Puja 25-12-2026)', () => {
  for (const c of Object.keys(CAPABILITIES) as Capability[]) if (can('FactoryView', c)) assert.ok(c.endsWith('.view') || c === 'drawings.file', c);
  assert.equal(can('FactoryView', 'production.view'), true);
  for (const c of ['money.view', 'po.view', 'people.view', 'costing.view', 'approvals.view'] as Capability[]) assert.equal(can('FactoryView', c), false, c);
  assert.equal(isFactoryLogin('FactoryView'), true);
  assert.ok(pageInRoleMenu('FactoryView', homeForRole('FactoryView')));
  for (const p of ['/factory/stock', '/plan', '/production']) assert.equal(pageInRoleMenu('FactoryView', p), true, p);
  for (const p of ['/orders', '/orders/29', '/inspection', '/execution', '/accounts', '/purchase', '/enquiry', '/admin/people', '/admin/users', '/qc-print', '/factory/cash-voucher']) assert.equal(pageInRoleMenu('FactoryView', p), false, p);
});
