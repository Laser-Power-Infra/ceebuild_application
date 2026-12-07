import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  HIDDEN_MODULES,
  filterLinks,
  filterNavGroups,
  hiddenModules,
  hiddenRules,
  isHrefHidden,
  isPathHidden,
  isRouteVisible,
  matchesRule,
  parseShowList,
  parseSpecOnly,
} from '../src/lib/moduleVisibility';
import { NAV_GROUPS } from '../src/lib/navigation';

test('CEEBUILD_SPEC_ONLY parsing: on by default, false / 0 / off / no switch it off', () => {
  assert.equal(parseSpecOnly(undefined), true);
  assert.equal(parseSpecOnly(''), true);
  assert.equal(parseSpecOnly('true'), true);
  assert.equal(parseSpecOnly('1'), true);
  assert.equal(parseSpecOnly('on'), true);
  for (const v of ['false', 'FALSE', ' 0 ', 'off', 'Off', 'no']) assert.equal(parseSpecOnly(v), false, v);
});

test('CEEBUILD_SHOW_MODULES parsing', () => {
  assert.deepEqual(parseShowList(undefined), []);
  assert.deepEqual(parseShowList(' /production/daily/old , production/ ,, / '), ['/production/daily/old', '/production']);
});

test('prefix and exact rules', () => {
  const prefix = { path: '/production/daily/old' };
  assert.ok(matchesRule(prefix, '/production/daily/old'));
  assert.ok(matchesRule(prefix, '/production/daily/old/'));
  assert.ok(matchesRule(prefix, '/production/daily/old/x'));
  assert.ok(!matchesRule(prefix, '/production/daily/older'));
  assert.ok(!matchesRule(prefix, '/production/daily'));
  const exact = { path: '/production', exact: true };
  assert.ok(matchesRule(exact, '/production'));
  assert.ok(matchesRule(exact, '/production/'));
  assert.ok(!matchesRule(exact, '/production/daily'));
  assert.ok(!matchesRule(exact, '/production/plan'));
});

test('env switch: default hides, off shows everything, force-show list un-hides', () => {
  assert.equal(hiddenModules({}).length, HIDDEN_MODULES.length);
  assert.deepEqual(hiddenModules({ CEEBUILD_SPEC_ONLY: 'false' }), []);
  assert.deepEqual(hiddenModules({ CEEBUILD_SPEC_ONLY: '0' }), []);
  assert.equal(isRouteVisible('/production/daily/old', {}), false);
  assert.equal(isRouteVisible('/production/daily/old', { CEEBUILD_SPEC_ONLY: 'off' }), true);
  // force-show: exact module path, or a parent prefix
  assert.equal(isRouteVisible('/production/daily/old', { CEEBUILD_SHOW_MODULES: '/production/daily/old' }), true);
  assert.equal(isRouteVisible('/production', { CEEBUILD_SHOW_MODULES: '/production/daily/old' }), false);
  assert.equal(isRouteVisible('/production', { CEEBUILD_SHOW_MODULES: '/production' }), true);
  assert.equal(isRouteVisible('/production/daily/old', { CEEBUILD_SHOW_MODULES: '/production' }), true);
  // a show prefix deeper than the module does not un-hide it
  assert.equal(isRouteVisible('/production', { CEEBUILD_SHOW_MODULES: '/production/x' }), false);
});

test('kept routes, /api/*, prints and server-side data flows are never hidden', () => {
  const rules = hiddenRules({});
  for (const p of ['/production/daily', '/production/daily/list', '/production/daily/map', '/production/plan', '/factory/summary', '/home', '/', '/login', '/qc-print', '/job-card/3', '/admin/users']) {
    assert.equal(isPathHidden(p, rules), false, p);
  }
  for (const p of ['/api/production/daily/export', '/api/n8n/leakage-checks', '/api']) assert.equal(isPathHidden(p, [{ path: '/api' }, { path: '/production' }]), false, p);
  assert.equal(isHrefHidden('/production?x=1', rules), true);
  assert.equal(isHrefHidden('/production/daily?x=1#y', rules), false);
  assert.equal(isHrefHidden('https://example.com/production', rules), false);
  assert.equal(isHrefHidden('/?tab=dockets', rules), false);
});

test('navigation filtering removes hidden items and keeps the rest', () => {
  const rules = hiddenRules({});
  const before = NAV_GROUPS.flatMap((g) => g.items.map((i) => i.href));
  const after = filterNavGroups(NAV_GROUPS, rules).flatMap((g) => g.items.map((i) => i.href));
  assert.ok(before.includes('/production'));
  assert.ok(!after.includes('/production'));
  assert.ok(after.includes('/production/daily'));
  assert.equal(after.length, before.filter((h) => !isHrefHidden(h, rules)).length);
  // off = unchanged (same object)
  assert.equal(filterNavGroups(NAV_GROUPS, hiddenRules({ CEEBUILD_SPEC_ONLY: 'false' })), NAV_GROUPS);
  // a group left empty is dropped
  const g = filterNavGroups([{ key: 'a', items: [{ href: '/production' }] }, { key: 'b', items: [{ href: '/home' }] }], rules);
  assert.deepEqual(g.map((x) => x.key), ['b']);
  assert.deepEqual(filterLinks([{ href: '/production/daily/old' }, { href: '/orders' }], rules), [{ href: '/orders' }]);
});

test('every hidden module still exists as a page (nothing deleted) and is documented', () => {
  const root = process.cwd();
  const doc = readFileSync(join(root, 'docs', 'module-visibility.md'), 'utf8');
  for (const m of HIDDEN_MODULES) {
    const parts = m.path.split('/').filter(Boolean).map((x) => (x === '*' ? '[id]' : x));
    assert.ok(existsSync(join(root, 'src', 'app', '(ops)', ...parts, 'page.tsx')) || existsSync(join(root, 'src', 'app', ...parts, 'page.tsx')), m.path);
    const key = m.tab ? `${m.path}?tab=${m.tab}` : m.path;
    assert.ok(doc.includes('`' + key + '`'), `doc row for ${key}`);
    assert.ok(m.label && m.reason);
  }
});

test('strict pass 2: wildcard and tab rules', () => {
  const rules = hiddenModules({});
  assert.equal(isPathHidden('/orders/12/legacy', rules), true);
  assert.equal(isPathHidden('/orders/12', rules), false);
  assert.equal(isPathHidden('/', rules, 'logs'), false); // shown again 07-12-2026 (Admin left panel links)
  assert.equal(isPathHidden('/', rules, 'dockets'), false);
  assert.equal(isPathHidden('/', rules), false);
  assert.equal(isHrefHidden('/?tab=master', rules), false); // Master dropdowns shown again 07-12-2026
  assert.equal(isHrefHidden('/?tab=terms', rules), false);
  assert.equal(isPathHidden('/', hiddenModules({ CEEBUILD_SHOW_MODULES: '/?tab=logs' }), 'logs'), false);
});
