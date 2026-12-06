import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NAV_GROUPS, NAV_HREFS } from '../src/lib/navigation';
import { can, canSeeNav, navSectionsFor, ordersScopeFor, pageInRoleView, splitNavSections } from '../src/lib/auth/permissions';
import { ORDER_GROUPS, filterRows, nextAction, splitSections, type OrderSectionDef } from '../src/lib/orders/orderLayout';
import { buildAskPrompt, cleanText, scrubMoney, speakable } from '../src/lib/ai/askAbout';

test('sidebar has the 6 views in order (Puja 05-12-2026)', () => {
  assert.deepEqual(
    NAV_GROUPS.map((g) => g.label),
    ['Admin', 'Management', 'Purchase', 'Accounts', 'Sales & Execution', 'Production'],
  );
});

test('a page shared by two sections shows once for a role that sees both', async () => {
  const { dedupeNav } = await import('../src/lib/navigation');
  const all = dedupeNav(NAV_GROUPS);
  const hrefs = all.flatMap((g) => g.items.map((i) => i.href));
  assert.equal(new Set(hrefs).size, hrefs.length);
  assert.equal(all.find((g) => g.key === 'accounts')!.items.filter((i) => i.href === '/billing').length, 1);
  assert.ok(!all.find((g) => g.key === 'execution')!.items.some((i) => i.href === '/billing'), 'billing once (first section)');
  // Each section alone still lists its shared pages.
  assert.ok(NAV_GROUPS.find((g) => g.key === 'execution')!.items.some((i) => i.href === '/billing'));
});

test('every screen linked before the simplification is still in the sidebar', () => {
  const before = [
    '/home', '/home/pending-orders', '/overview', '/?tab=dockets', '/costing/enquiries', '/?tab=terms', '/orders', '/planning/validation',
    '/planning/approvals', '/planning/indent', '/planning/receipt', '/planning/store-stock', '/planning/production', '/planning/part-codes',
    '/planning/register', '/planning/legacy-files', '/production/plan', '/production/daily', '/production/drawings', '/production',
    '/production/outside', '/execution', '/quality/lab' /* was /production/instruments (template QA-01) */, '/finance', '/finance/receivables', '/finance/payables', '/billing',
    '/finance/tally', '/admin/costing', '/admin/drawings', '/admin/drawing-standards', '/admin/sections', '/admin/machines', '/admin/vendors',
    '/admin/planning', '/admin/legacy', '/?tab=master', '/?tab=logs',
  ];
  for (const h of before) assert.ok(NAV_HREFS.includes(h), h);
  const keys = NAV_GROUPS.flatMap((g) => g.items.map((i) => i.key));
  assert.equal(new Set(keys).size, keys.length, 'nav keys unique');
});

test('legacy / masters under Admin, finance under Management and Accounts', () => {
  const g = (k: string) => NAV_GROUPS.find((x) => x.key === k)!;
  for (const k of ['legacy', 'legacy-files', 'planning-register', 'logs', 'master']) assert.ok(g('admin').items.some((i) => i.key === k), k);
  assert.ok(g('mgt').items.some((i) => i.key === 'finance-profit'));
  assert.ok(g('accounts').items.some((i) => i.key === 'finance-tally'));
});

test('Production sees only Factory and Quality, strict; office staff see Orders first; Admin all', () => {
  const { main, more } = splitNavSections('Production', NAV_GROUPS);
  assert.deepEqual(main.map((g) => g.key), ['production']);
  assert.deepEqual(more, []);
  const office = splitNavSections('User', NAV_GROUPS);
  assert.deepEqual(office.main.map((g) => g.key), ['mgt', 'execution']);
  assert.equal(office.main.length + office.more.length, NAV_GROUPS.length);
  assert.ok(office.main.find((g) => g.key === 'execution')!.items.some((i) => i.href === '/execution'), 'dispatch in Sales & Execution');
  assert.equal(splitNavSections('Admin', NAV_GROUPS).main.length, NAV_GROUPS.length);
  assert.equal(navSectionsFor(null).sections, null);
});

test('Production: own orders only, no Home cockpit / Control Tower, money still hidden', () => {
  assert.equal(ordersScopeFor('Production'), 'production');
  assert.equal(ordersScopeFor('Admin'), 'all');
  assert.ok(!pageInRoleView('Production', '/home'));
  assert.ok(!pageInRoleView('Production', '/home/pending-orders'));
  assert.ok(!pageInRoleView('Production', '/overview'));
  assert.ok(pageInRoleView('Production', '/production/daily'));
  assert.ok(pageInRoleView('Admin', '/home'));
  assert.ok(canSeeNav('Production', 'my-orders'));
  assert.ok(!can('Production', 'money.view'));
  assert.ok(!canSeeNav('Production', 'billing'));
});

const SECTIONS: OrderSectionDef[] = [
  { key: 'summary', label: 'Summary', group: 'overview', alwaysShow: true },
  { key: 'bom', label: 'BOM', group: 'documents', alwaysShow: true },
  { key: 'mails', label: 'Mails', group: 'documents' },
  { key: 'extra', label: 'Added by another branch' },
  { key: 'indent', label: 'Indent', group: 'indents' },
  { key: 'receipt', label: 'Receipt', group: 'indents' },
];

test('order page: 9 template tabs (ORD-01), empty sub-sections folded, next-action target kept', () => {
  assert.deepEqual(ORDER_GROUPS.map((g) => g.label), ['Overview', 'Financial status', 'Documents', 'Indents', 'Production', 'Inspection plan', 'Dispatch & billing', 'Pending', 'Mail threads']);
  const counts = { mails: 0, indent: 0, receipt: 3, extra: 0 };
  const docs = splitSections(SECTIONS, 'documents', counts);
  assert.deepEqual(docs.shown.map((s) => s.key), ['bom']);
  assert.deepEqual(docs.empty.map((s) => s.key), ['mails', 'extra']); // no group = Documents
  const mat = splitSections(SECTIONS, 'indents', counts, ['indent']);
  assert.deepEqual(mat.shown.map((s) => s.key), ['indent', 'receipt']);
  // Counts not loaded yet: nothing hidden.
  assert.equal(splitSections(SECTIONS, 'documents', null).empty.length, 0);
});

test('order page: next action per stage, dropped section when the role cannot open it', () => {
  assert.deepEqual(nextAction('BOM correct'), { label: 'Raise the RM indent', section: 'indent' });
  assert.deepEqual(nextAction('Dispatched', (k) => k !== 'billing'), { label: 'Raise the invoice', section: null });
  assert.equal(nextAction('Closed'), null);
});

test('long tables: search on all words, collapsed to the limit unless all', () => {
  const rows = ['angle 50x50', 'channel 100', 'angle 65x65', 'flat 25x3'];
  assert.deepEqual(filterRows(rows, 'angle', (r) => r, 1, false), { rows: ['angle 50x50'], matching: 2 });
  assert.deepEqual(filterRows(rows, '', (r) => r, 2, true).rows.length, 4);
  assert.deepEqual(filterRows(rows, 'angle 65', (r) => r, 10, false).rows, ['angle 65x65']);
});

test('ask about this: money scrubbed for roles without money.view', () => {
  const t = 'PO value Rs 12,34,567.50 · billed ₹ 4,00,000 · rate: 49.80 · Quoted MT 12.5 · 1,200/- paid';
  const s = scrubMoney(t);
  assert.ok(!/12,34,567|4,00,000|49\.80|1,200/.test(s), s);
  assert.ok(s.includes('12.5'), 'MT kept');
  const p = buildAskPrompt({ text: t, page: '/orders/5', title: 'Order', money: false });
  assert.ok(!p.user.includes('12,34,567'));
  assert.ok(p.system.includes('hidden'));
  assert.ok(buildAskPrompt({ text: t, page: '/orders/5', money: true }).user.includes('12,34,567'));
});

test('read aloud text: cleaned and spoken in words', () => {
  assert.equal(cleanText('  a \n  b  '), 'a b');
  assert.ok(cleanText('x'.repeat(5000)).length < 3100);
  assert.equal(speakable('Rs 100 · 5 MT'), 'rupees 100, 5 metric tonnes');
});

test('hub left panel: six sections, every link once for Admin (Puja 05-12-2026)', async () => {
  const { railLayout } = await import('../src/lib/ui/hubNav');
  const { ROLES, SCREENS } = await import('../src/lib/ui/hub');
  const rail = railLayout(ROLES.admin.screens, (s) => SCREENS[s].href);
  // Left panel regroup (Puja 06-12-2026): one head per page.
  assert.deepEqual(rail.map((s) => s.en), ['Home', 'Sales', 'Orders', 'Purchase', 'Factory', 'Quality (QC)', 'Dispatch', 'Accounts', 'Admin']);
  const hrefs = rail.flatMap((sec) => sec.entries.flatMap((e) => [SCREENS[e.screen].href, ...e.nodes.flatMap((n) => [n.href, ...(n.kids ?? []).map((k) => k.href)]).filter((h): h is string => !!h)]));
  // A screen kept only for its sub-links may repeat its own link; every sub-link is once.
  const subs = rail.flatMap((sec) => sec.entries.flatMap((e) => e.nodes.flatMap((n) => [n.href, ...(n.kids ?? []).map((k) => k.href)]).filter((h): h is string => !!h)));
  assert.equal(new Set(subs).size, subs.length);
  assert.ok(!rail.some((sec) => sec.entries.some((e) => e.screen === 'plan')), 'Daily plan repeats Factory entry – dropped for Admin');
  assert.ok(hrefs.includes('/plan'));
  // Production: Factory + Quality (QC: floor inspections only – the lab is the QC role's) + Dispatch.
  const prod = railLayout(ROLES.production.screens, (s) => SCREENS[s].href);
  assert.deepEqual(prod.map((s) => s.key), ['production', 'quality', 'dispatch']);
  assert.deepEqual(prod[0].entries[0].nodes.map((n) => n.en), ['Today', 'Production entry', 'Plan & job cards', 'Material in', 'Stock', 'Stores', 'Machines & maintenance', 'Scrap', 'Job work & galvanising', 'Factory records (Admin)', 'How the app works (workflow)']);
});
