import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hasAnyRole, isRole, joinRoles, roleParts } from '../src/lib/auth/session';
import { can, landingFor, navSectionsFor, ordersScopeFor } from '../src/lib/auth/permissions';
import { hubRolesOf, screensOfRoles } from '../src/lib/ui/hub';

test('six roles: several roles per login, Admin alone', () => {
  assert.deepEqual(roleParts('Accounts+Execution'), ['Accounts', 'Execution']);
  assert.ok(isRole('QC'));
  assert.ok(isRole('Accounts+Execution'));
  assert.ok(!isRole('Admin+Accounts'));
  assert.ok(!isRole('Accounts+Accounts'));
  assert.ok(!isRole('Accounts+Nobody'));
  assert.equal(joinRoles(['Execution', 'Accounts']), 'Accounts+Execution');
  assert.equal(joinRoles(['Execution', 'Admin']), 'Admin');
  assert.ok(hasAnyRole('Accounts+Execution', ['Execution']));
  assert.ok(!hasAnyRole('Accounts+Execution', ['Admin']));
});

test('a combined login may do what any of its roles may do', () => {
  assert.ok(can('Management', 'management.open'));
  assert.ok(!can('Execution', 'management.open'));
  assert.ok(can('Execution+Management', 'management.open'));
  assert.ok(can('QC', 'qa.edit'));
  assert.ok(!can('', 'qa.edit'));
});

test('landing, sections and order scope per role', () => {
  assert.equal(landingFor('QC'), '/quality');
  assert.equal(landingFor('Execution'), '/home'); // seven roles: the old Marketing / Execution is Office
  assert.equal(landingFor('Management'), '/home');
  assert.equal(ordersScopeFor('Production+QC'), 'production');
  assert.equal(ordersScopeFor('Production+Execution'), 'all');
  const v = navSectionsFor('Purchase+QC');
  assert.ok(v.strict);
  assert.deepEqual([...(v.sections ?? [])].sort(), ['production', 'purchase']);
});

test('left panel: screens of every role once', () => {
  assert.deepEqual(hubRolesOf('Accounts+Execution'), ['accounts', 'office']);
  assert.deepEqual(hubRolesOf('User'), ['office']);
  const s = screensOfRoles(['office', 'qc']);
  assert.equal(new Set(s).size, s.length);
  assert.ok(s.includes('quality') && s.includes('order'));
});
