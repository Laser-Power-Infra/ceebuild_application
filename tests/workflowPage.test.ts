import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PAGE_TABS, SUB_NAV, type NavLeaf, type NavNode } from '../src/lib/ui/hubNav';
import { ROLES, SCREENS } from '../src/lib/ui/hub';
import { SIDE_INPUTS, STAGES, stageNo } from '../src/lib/workflow/stages';

const pathOf = (h: string) => h.split('?')[0];

test('workflow page: in every role menu once, opens for every role, found as "How the app works"', async () => {
  const { screenHrefFor } = await import('../src/lib/ui/hub');
  const { railLayout, searchMenu } = await import('../src/lib/ui/hubNav');
  const { pageInRoleMenu } = await import('../src/lib/ui/menuAccess');
  for (const r of Object.keys(ROLES) as (keyof typeof ROLES)[]) {
    const m = railLayout(ROLES[r].screens, (s) => screenHrefFor([r], s), SUB_NAV, { roles: [r], admin: r === 'admin' });
    const n = m.flatMap((s) => s.entries.flatMap((e) => e.nodes.flatMap((x) => x.kids ?? [x as NavLeaf]))).filter((k) => k.href === '/workflow').length;
    assert.equal(n, 1, r);
  }
  for (const role of ['User', 'Production', 'QC', 'Accounts', 'Purchase']) assert.ok(pageInRoleMenu(role, '/workflow'), role);
  assert.ok(searchMenu('how the app works').some((h) => h.href === '/workflow'));
});

function navHrefs(): Set<string> {
  const out = new Set<string>();
  const leaf = (l: NavLeaf) => { if (l.href) out.add(l.href); (l.tabs ?? []).forEach(leaf); };
  const node = (n: NavNode) => { if (n.href) out.add(n.href); (n.kids ?? []).forEach(leaf); (n.tabs ?? []).forEach(leaf); };
  Object.values(SUB_NAV).forEach((ns) => (ns ?? []).forEach(node));
  Object.entries(PAGE_TABS).forEach(([k, ls]) => { out.add(k); ls.forEach(leaf); });
  Object.values(SCREENS).forEach((s) => out.add(s.href));
  return out;
}

test('workflow: stages in the business order', () => {
  assert.deepEqual(
    STAGES.map((s) => s.title),
    ['Enquiry', 'Costing / offer', 'PO intake', 'Order', 'Drawings / BOM / approvals', 'Indent / purchase', 'RM receipt', 'Production stages', 'Galvanising', 'QC / inspection', 'Packing / dispatch', 'Billing / Tally', 'Collections'],
  );
  const prod = STAGES.find((s) => s.id === 'production');
  assert.deepEqual(prod?.steps, ['Cutting', 'Punching / drilling', 'Notching', 'Bending', 'Welding', 'Threading (outside, G.M. Dalui)', 'Marking / numbering']);
  assert.equal(new Set(STAGES.map((s) => s.id)).size, STAGES.length);
});

test('workflow: every stage has who / what / rules / links with known roles', () => {
  for (const s of STAGES) {
    assert.ok(s.who.length > 0, `${s.id} who`);
    for (const w of s.who) assert.ok(ROLES[w.role], `${s.id} role ${w.role}`);
    assert.ok(s.what.trim().length > 20, `${s.id} what`);
    assert.ok(s.rules.length >= 1, `${s.id} rules`);
    assert.ok(s.links.length >= 1, `${s.id} links`);
  }
});

test('workflow: every link is a real menu / tab / screen href (never invented)', () => {
  const all = navHrefs();
  const paths = new Set([...all].map(pathOf));
  const links = [...STAGES.flatMap((s) => s.links), ...SIDE_INPUTS.flatMap((i) => i.links)];
  for (const l of links) {
    assert.ok(paths.has(pathOf(l.href)), `unknown path ${l.href}`);
    assert.ok(all.has(l.href), `href not in the menu as written: ${l.href}`);
  }
});

test('workflow: side inputs feed real stages (n8n -> enquiry / PO, masters -> costing, Tally -> billing / collections)', () => {
  for (const i of SIDE_INPUTS) for (const f of i.feeds) assert.ok(stageNo(f) > 0, `${i.id} feeds ${f}`);
  const feeds = (id: string) => SIDE_INPUTS.find((i) => i.id === id)?.feeds ?? [];
  assert.ok(feeds('n8n').includes('enquiry') && feeds('n8n').includes('po'));
  assert.ok(feeds('masters').includes('costing'));
  assert.ok(feeds('tally').includes('billing') && feeds('tally').includes('collections'));
});
