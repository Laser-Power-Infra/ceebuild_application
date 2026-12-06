import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PAGE_TABS, SUB_NAV, activeSubHref, railLayout, type NavLeaf } from '../src/lib/ui/hubNav';
import { SCREENS, ROLES } from '../src/lib/ui/hub';
import { fmtDay, fmtStamp, tallyFreshLine } from '../src/lib/finance/tallyFreshness';
import { autoLink, partyKey, resolverOf } from '../src/lib/finance/partyMap';

const href = (s: keyof typeof SCREENS) => SCREENS[s].href;
// A head and its first sub-item share the href (the head opens the first sub-item) – count it once.
const flat = (ls: NavLeaf[]): NavLeaf[] => ls.flatMap((l) => [l, ...flat((l.tabs ?? []).filter((t) => t.href !== l.href))]);

test('page tabs nest under their menu item; first sub-item = the page itself (Puja 06-12-2026)', () => {
  for (const [h, tabs] of Object.entries(PAGE_TABS)) assert.equal(tabs[0].href, h, `${h} first tab`);
  const rail = railLayout(ROLES.accounts.screens, href);
  const nodes = rail.flatMap((s) => s.entries.flatMap((e) => e.nodes));
  const acc = nodes.find((n) => n.href === '/accounts');
  assert.ok(acc?.tabs, 'Accounts has sub-items');
  const hrefs = flat(acc!.tabs!).map((t) => t.href).filter(Boolean);
  assert.ok(hrefs.includes('/accounts/payments'));
  assert.ok(hrefs.includes('/accounts/lc-bg?tab=bills'), 'LC / BG tabs nested one level deeper');
  assert.ok(acc!.tabs!.some((t) => t.head), 'long list grouped under sub-headings');
});

test('every link once across the rail, incl. page tabs', () => {
  const rail = railLayout(ROLES.admin.screens, href, SUB_NAV, { admin: true });
  const all = rail.flatMap((s) => s.entries.flatMap((e) => flat(e.nodes.flatMap((n) => (n.kids ? n.kids : [n as NavLeaf])))));
  const links = all.filter((l) => !l.head && l.href).map((l) => l.href!);
  assert.equal(links.length, new Set(links).size, 'no duplicate hrefs');
});

test('screen whose own page has tabs (Dispatch registers) still shows them', () => {
  const rail = railLayout(ROLES.production.screens, href);
  const nodes = rail.flatMap((s) => s.entries.flatMap((e) => e.nodes));
  const links = flat(nodes.flatMap((n) => n.kids ?? [n as NavLeaf])).map((l) => l.href);
  assert.ok(links.includes('/execution?reg=galv'));
});

test('Tally figures are Admin > Data imports only; admin-only items hidden from others', () => {
  const accRail = railLayout(ROLES.accounts.screens, href);
  const accLinks = accRail.flatMap((s) => s.entries.flatMap((e) => flat(e.nodes.flatMap((n) => n.kids ?? [n as NavLeaf])))).map((l) => l.href);
  assert.ok(!accLinks.includes('/finance/tally'));
  assert.ok(!accLinks.includes('/finance/tally-coverage'));
  const adm = railLayout(ROLES.admin.screens, href, SUB_NAV, { admin: true });
  const admLinks = adm.flatMap((s) => s.entries.flatMap((e) => flat(e.nodes.flatMap((n) => n.kids ?? [n as NavLeaf])))).map((l) => l.href);
  assert.ok(admLinks.includes('/finance/tally'));
  assert.ok(admLinks.includes('/?tab=master'));
  const office = railLayout(ROLES.office.screens, href);
  const offLinks = office.flatMap((s) => s.entries.flatMap((e) => flat(e.nodes.flatMap((n) => n.kids ?? [n as NavLeaf])))).map((l) => l.href);
  assert.ok(!offLinks.includes('/?tab=master'), 'admin-only leaf hidden for office');
});

test('the open sub-item is the active one; bare page = first sub-item', () => {
  const rail = railLayout(ROLES.accounts.screens, href);
  const nodes = rail.flatMap((s) => s.entries.flatMap((e) => e.nodes));
  assert.equal(activeSubHref('/accounts/lc-bg', '?tab=bills', nodes), '/accounts/lc-bg?tab=bills');
  assert.equal(activeSubHref('/accounts/lc-bg', '', nodes), '/accounts/lc-bg');
  assert.equal(activeSubHref('/accounts/budget', '', nodes), '/accounts/budget');
});

test('Tally data line: period + last import, amber after the setting', () => {
  assert.equal(fmtDay('2026-04-01'), '01-Apr-2026');
  assert.equal(fmtStamp(new Date('2026-12-05T12:40:00Z')), '05-Dec-2026 6:10 PM');
  const f = { from: '2026-04-01', to: '2026-11-30', lastAt: new Date('2026-12-05T12:40:00Z') };
  const fresh = tallyFreshLine(f, new Date('2026-12-06T06:00:00Z'), 7);
  assert.equal(fresh.text, 'Tally data: 01-Apr-2026 to 30-Nov-2026 · last updated 05-Dec-2026 6:10 PM');
  assert.equal(fresh.stale, false);
  assert.equal(tallyFreshLine(f, new Date('2026-12-14T06:00:00Z'), 7).stale, true);
  assert.deepEqual(tallyFreshLine({ from: null, to: null, lastAt: null }, new Date(), 7), { text: 'Tally data: not loaded yet', stale: true });
});

test('party map: same GSTIN / exact name auto-link; unclear waits for Accounts', () => {
  const apps = [
    { name: 'Laser Power & Infra Limited', partyId: 1, gstin: '19AAACL1234A1Z5', source: 'Party master' },
    { name: 'Solitare Metallic Company', partyId: 2, gstin: null, source: 'Party master' },
    { name: 'Sinha Enterprise', partyId: 3, gstin: null, source: 'Party master' },
  ];
  assert.equal(partyKey('M/s. Laser Power & Infra Pvt. Ltd.'), partyKey('Laser Power and Infra Limited'));
  assert.equal(autoLink({ name: 'LASER POWER AND INFRA PVT LTD', gstin: '19AAACL1234A1Z5', sources: [] }, apps).status, 'AUTO_GSTIN');
  assert.equal(autoLink({ name: 'SOLITARE METALLIC COMPANY', gstin: null, sources: [] }, apps).status, 'AUTO_EXACT');
  const p = autoLink({ name: 'Sinha Enterprises', gstin: null, sources: [] }, apps);
  assert.equal(p.status, 'PENDING');
  assert.ok(p.candidates.some((c) => c.name === 'Sinha Enterprise'));
  const r = resolverOf([{ tallyName: 'SOLITARE METALLIC COMPANY', appName: 'Solitare Metallic Company', status: 'AUTO_EXACT' }, { tallyName: 'X', appName: 'Y', status: 'PENDING' }]);
  assert.equal(r('Solitare Metallic Company '.toUpperCase()), 'Solitare Metallic Company');
  assert.equal(r('X'), 'X');
});

test('Tally party names page is a sub-item under Accounts', () => {
  assert.ok(PAGE_TABS['/accounts'].some((t) => t.href === '/accounts/party-map'));
  assert.equal(activeSubHref('/accounts/party-map', '', PAGE_TABS['/accounts']), '/accounts/party-map');
});
