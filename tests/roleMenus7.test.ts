import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ROLES, SCREENS, hubRolesOf, mainScreensFor, screenHrefFor, type HubRole } from '../src/lib/ui/hub';
import { railLayout, searchMenu, SUB_NAV, type NavLeaf } from '../src/lib/ui/hubNav';
import { pageInRoleMenu } from '../src/lib/ui/menuAccess';
import { mergedOfficeRole } from '../src/lib/auth/session';
import { purchaseHomeFigures } from '../src/lib/purchase/homeTiles';

// Seven roles (Puja 06-12-2026).
const menu = (r: HubRole, adminOnly = false) =>
  railLayout(ROLES[r].screens, (s) => screenHrefFor([r], s), SUB_NAV, { roles: [r], admin: r === 'admin' || r === 'management', adminOnly, main: mainScreensFor([r]) });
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
    // The screen button and a registers group starting with its own page count once; headless = no button.
    if (!e.headless && !kids.some((k) => k.href === own)) out.push(own);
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
  assert.deepEqual(m.Sales, ['Enquiries', 'Offers & costing', 'Expense', 'Dispatch Docs', 'Follow-ups & pipeline']);
  // Drawing follow-ups (Puja 10-12-2026): daily mails to the client for approved drawings / drawings to confirm.
  assert.deepEqual(m.Orders, ['New order', 'Drawing & QAP approvals', 'Drawing follow-ups', 'Client query follow-ups', 'Order Rebuild', 'Mails to confirm', 'Pending orders', 'Order trace', 'Client reports']);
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
  assert.deepEqual(m.Purchase, ['RM indent', 'Merged plan (all indents)', 'Purchase plan', 'Indent lines to approve', 'Indents for consumables', 'Purchase orders', 'PO placed by mail', 'Rolling, delivery & unloading plan', 'Suppliers & rates', 'Material inwards pending', 'Purchase / fasteners inward', 'Mill TCs – upload']);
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
  const homes: Record<string, string> = { User: '/home', Production: '/receive', QC: '/quality', Purchase: '/purchase/home', Accounts: '/accounts' };
  for (const [r, home] of Object.entries(homes)) assert.ok(pageInRoleMenu(r, home), r);
});

// Menu fixes for every role (Puja 06-12-2026, Factory excepted – its own restructure).
test('every role (but Factory) starts with Today / My tasks; no heading repeated inside itself', () => {
  for (const r of ['admin', 'office', 'qc', 'purchase', 'accounts', 'management'] as HubRole[]) {
    const m = menu(r, r === 'admin');
    assert.equal(m[0].entries[0].screen, 'home', r);
    assert.ok(['/home', '/my-tasks'].includes(screenHrefFor([r], 'home')), r);
    for (const sec of m) for (const e of sec.entries) for (const n of e.nodes) {
      assert.notEqual(n.en.toLowerCase(), sec.en.toLowerCase(), `${r}: "${n.en}" inside "${sec.en}"`);
    }
    // A section that is one screen of the same name shows no separate heading.
    for (const sec of m) if (sec.entries.length === 1 && SCREENS[sec.entries[0].screen].en === sec.en && !sec.entries[0].headless) assert.ok(sec.hideHead, `${r}: ${sec.en}`);
  }
  assert.ok(!pageInRoleMenu('QC', '/home'), 'QC Today = My tasks, not the cockpit');
  assert.ok(pageInRoleMenu('QC', '/my-tasks') && pageInRoleMenu('Accounts', '/my-tasks'));
});

test('Accounts: dashboard on top, 4 groups, Tally sales ↔ orders; cost mapping / inter-company to Management', () => {
  assert.equal(SCREENS.money.href, '/accounts');
  const m = menu('accounts');
  const acc = m.find((s) => s.entries.some((e) => e.screen === 'money'))!;
  const e = acc.entries.find((x) => x.screen === 'money')!;
  assert.ok(!e.headless, 'Accounts button (dashboard) on top');
  assert.deepEqual(e.nodes.map((n) => n.en), ['Billing', 'Collections', 'Payments & bank', 'Tally checks']);
  const labs = labels('accounts').flatMap(([, l]) => l);
  assert.ok(labs.includes('Tally sales ↔ orders') && !labs.some((l) => l.startsWith('Sales not mapped')));
  const h = hrefs('accounts');
  for (const x of ['/accounts/mapping', '/accounts/group', '/accounts/settings']) assert.ok(!h.includes(x), x);
  assert.ok(searchMenu('sales not mapped').some((x) => x.href === '/accounts/sales-map'), 'old name found by search');
  // Still opens them (record pages / search), and Management lists them.
  assert.ok(pageInRoleMenu('Accounts', '/accounts/mapping'));
  const mh = hrefs('management');
  assert.ok(mh.includes('/accounts/mapping') && mh.includes('/accounts/group'));
  assert.ok(hrefs('admin', true).includes('/accounts/settings'), 'Accounts settings in Admin');
});

test('QC: lot sampling / stage inspection first, registers lower down', () => {
  const qc = menu('qc').find((s) => s.entries.some((e) => e.screen === 'quality'))!;
  const kids = qc.entries.find((e) => e.screen === 'quality')!.nodes.flatMap((n) => n.kids ?? [n as NavLeaf]).filter((k) => !k.head);
  assert.equal(kids[0].en, 'Lot sampling / stage inspection');
  assert.equal(kids[0].href, '/factory/qc');
  const at = (x: string) => kids.findIndex((k) => k.en.startsWith(x));
  for (const reg of ['Instruments', 'NCR (faults)', 'Calibration reports']) assert.ok(at(reg) > at('QA check lines'), reg);
  assert.ok(pageInRoleMenu('QC', '/factory/qc'));
});

test('Management: about 10 items, the rest under More (view only); still opens every page', () => {
  const m = menu('management');
  const main = m.filter((s) => !s.more);
  const n = main.reduce((a, s) => a + s.entries.reduce((b, e) => b + (e.headless ? 0 : 1) + e.nodes.flatMap((x) => x.kids ?? [x as NavLeaf]).filter((k) => !k.head && k.href).length, 0), 0);
  assert.ok(n >= 10 && n <= 13, `main items ${n}`);
  const mainLabels = main.flatMap((s) => s.entries.flatMap((e) => e.nodes.map((x) => x.en)));
  for (const x of ['Approvals', 'MIS dashboard', 'EBITDA, stock & order profit', 'Order trace', 'Client reports', 'Receivables / payables summary', '13-week cash flow', 'Budget']) assert.ok(mainLabels.includes(x), x);
  assert.ok(m.some((s) => s.more && s.entries.some((e) => e.screen === 'receive')), 'Factory under More');
  assert.ok(pageInRoleMenu('Management', '/factory/stores'));
  // Admin keeps its full layout (Order trace under Orders).
  const adm = menu('admin', true);
  assert.ok(!adm.some((s) => s.more));
  assert.ok(adm.find((s) => s.key === 'office')!.entries[0].nodes.some((x) => x.en === 'Order trace'));
});

test('Admin: settings, masters, imports and Open items in the ADMIN block', () => {
  const adm = menu('admin', true).find((s) => s.key === 'admin')!;
  assert.ok(adm.entries.some((e) => e.screen === 'open'));
  const groups = adm.entries.find((e) => e.screen === 'masters')!.nodes.map((n) => n.en);
  for (const g of ['Settings', 'Masters', 'Data imports']) assert.ok(groups.includes(g), g);
  const h = hrefs('admin', true);
  for (const x of ['/?tab=terms', '/?tab=logs', '/?tab=master', '/admin/costing', '/admin/planning', '/finance/tally', '/open']) assert.ok(h.includes(x), x);
});
