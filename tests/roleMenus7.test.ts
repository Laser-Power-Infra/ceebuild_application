import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ROLES, SCREENS, hubRolesOf, screenHrefFor, type HubRole } from '../src/lib/ui/hub';
import { railLayout, SUB_NAV, type NavLeaf } from '../src/lib/ui/hubNav';
import { pageInRoleMenu } from '../src/lib/ui/menuAccess';
import { mergedOfficeRole } from '../src/lib/auth/session';
import { purchaseHomeFigures } from '../src/lib/purchase/homeTiles';

// Seven roles (Puja 06-12-2026).
const menu = (r: HubRole, adminOnly = false) =>
  railLayout(ROLES[r].screens, (s) => screenHrefFor([r], s), SUB_NAV, { roles: [r], admin: r === 'admin' || r === 'management', adminOnly });
const labels = (r: HubRole) => menu(r).map((sec) => [sec.en, sec.entries.flatMap((e) => e.nodes.flatMap((n) => (n.kids ?? [n as NavLeaf]).filter((k) => !k.head && k.href).map((k) => k.en)))] as const);
const hrefs = (r: HubRole, adminOnly = false) => {
  const out: string[] = [];
  const v = (l: NavLeaf) => {
    if (l.href && !l.head) out.push(l.href);
    (l.tabs ?? []).filter((t) => t.href !== l.href).forEach(v);
  };
  for (const sec of menu(r, adminOnly)) for (const e of sec.entries) {
    const own = screenHrefFor([r], e.screen);
    const kids = e.nodes.flatMap((n) => n.kids ?? [n as NavLeaf]);
    // The screen button and a registers group starting with its own page count once.
    if (!kids.some((k) => k.href === own)) out.push(own);
    kids.forEach(v);
  }
  return out;
};

test('seven roles: Marketing / Execution is Office', () => {
  assert.deepEqual(Object.keys(ROLES).sort(), ['accounts', 'admin', 'management', 'office', 'production', 'purchase', 'qc']);
  assert.deepEqual(hubRolesOf('Execution'), ['office']);
  assert.equal(mergedOfficeRole('Execution'), 'User');
  assert.equal(mergedOfficeRole('Execution+Purchase'), 'User+Purchase');
  assert.equal(mergedOfficeRole('Accounts+Execution'), 'User+Accounts');
  assert.equal(mergedOfficeRole('Purchase'), 'Purchase');
});

test('Office menu: Today · Sales · Orders · Client inspection · Dispatch, no purchase', () => {
  const m = Object.fromEntries(labels('office'));
  assert.deepEqual(Object.keys(m), ['Today', 'Sales', 'Orders', 'Client inspection', 'Dispatch']);
  assert.deepEqual(m.Today, ['My tasks', 'Approvals', 'How the app works (workflow)']);
  assert.deepEqual(m.Sales, ['Enquiries', 'Costing & offers', 'Sales pipeline']);
  assert.deepEqual(m.Orders, ['New order', 'Drawing & QAP approvals', 'Pending orders', 'Order trace', 'Client reports']);
  assert.deepEqual(m['Client inspection'], ['Inspection offer', 'Inspection report · signed copy', 'Internal TC']);
  assert.ok(m.Dispatch.includes('Vehicles') && m.Dispatch.includes('Packing & weight lists'));
  const h = hrefs('office');
  for (const x of ['/planning/indent', '/planning/purchase', '/admin/vendors', '/purchase/section']) assert.ok(!h.includes(x), x);
});

test('Purchase menu and home', () => {
  const m = Object.fromEntries(labels('purchase'));
  assert.deepEqual(Object.keys(m), ['Today', 'Purchase']);
  assert.equal(screenHrefFor(['purchase'], 'home'), '/my-tasks');
  assert.equal(SCREENS.purchase.href, '/purchase/home');
  assert.deepEqual(m.Purchase, ['RM indent', 'RM purchase plan', 'Indents for consumables', 'Purchase orders', 'Suppliers & rates', 'Material inwards pending', 'Purchase / fasteners inward']);
  const f = purchaseHomeFigures([{ status: 'TO_ORDER', kg: 100 }, { status: 'QUOTE_AWAITED', kg: 50 }, { status: 'ORDERED', kg: 9 }], [{ balanceKg: 10, followUpDue: true }]);
  assert.deepEqual(f.toPlace, { n: 2, kg: 150 });
  assert.equal(f.openPos!.n, 1);
  assert.equal(purchaseHomeFigures(null, null).toPlace, null);
});

test('every page under one head only, in every role (Admin included)', () => {
  for (const r of Object.keys(ROLES) as HubRole[]) {
    const h = hrefs(r, r === 'admin');
    assert.equal(new Set(h).size, h.length, `${r}: ${h.filter((x, i) => h.indexOf(x) !== i).join(', ')}`);
  }
  const adm = menu('admin', true).flatMap((s) => s.entries.flatMap((e) => e.nodes.flatMap((n) => (n.kids ?? [n as NavLeaf]).map((k) => k.en))));
  assert.ok(!adm.includes('Dispatch & documents'), 'Dispatch & documents only as the screen button');
});

test('Terms, costing audit log, master dropdowns: Admin only', () => {
  for (const x of ['/?tab=terms', '/?tab=logs', '/?tab=master']) {
    assert.ok(hrefs('admin', true).includes(x), x);
    for (const r of ['office', 'management'] as HubRole[]) assert.ok(!hrefs(r).includes(x), `${r} ${x}`);
  }
});

test('a role opens only the pages of its menu (Admin / Management everything)', () => {
  assert.ok(pageInRoleMenu('User', '/costing/enquiries'));
  assert.ok(pageInRoleMenu('User', '/orders/12'));
  assert.ok(pageInRoleMenu('Execution', '/inspection'));
  assert.ok(!pageInRoleMenu('User', '/planning/indent'));
  assert.ok(!pageInRoleMenu('User', '/admin/vendors'));
  assert.ok(pageInRoleMenu('Purchase', '/purchase/home'));
  assert.ok(pageInRoleMenu('Purchase', '/admin/vendors'));
  assert.ok(pageInRoleMenu('Purchase', '/my-tasks'));
  assert.ok(!pageInRoleMenu('Purchase', '/home'));
  assert.ok(!pageInRoleMenu('Purchase', '/costing/enquiries'));
  assert.ok(pageInRoleMenu('Production', '/factory/stores'));
  assert.ok(!pageInRoleMenu('Production', '/costing/enquiries'));
  assert.ok(!pageInRoleMenu('Accounts', '/planning/indent'));
  assert.ok(pageInRoleMenu('Accounts', '/accounts/sales-map'));
  assert.ok(pageInRoleMenu('Admin', '/anything'));
  assert.ok(pageInRoleMenu('Management', '/admin/maintenance'));
  assert.ok(pageInRoleMenu('Purchase+User', '/costing/enquiries'));
  const homes: Record<string, string> = { User: '/home', Production: '/receive', QC: '/quality', Purchase: '/purchase/home', Accounts: '/accounts/tally' };
  for (const [r, home] of Object.entries(homes)) assert.ok(pageInRoleMenu(r, home), r);
});
