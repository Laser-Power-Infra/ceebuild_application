import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { ROLES, SCREENS, hubRolesOf, mainScreensFor, screenHrefFor, screensOfRoles, type HubRole } from '../src/lib/ui/hub';
import { PAGE_TABS, railLayout, searchMenu, SUB_NAV, type NavLeaf, type NavNode } from '../src/lib/ui/hubNav';
import { hrefOpensFor, pageInRoleMenu } from '../src/lib/ui/menuAccess';
import { hiddenModules, isHrefHidden } from '../src/lib/moduleVisibility';
import { can, pageInRoleView, pathCapability, type Capability } from '../src/lib/auth/permissions';

// Backlog 3.2 (Puja 08/09-12-2026, "Traceability / Audit trail 404"): every link of the left panel (screen buttons,
// SUB_NAV items and their page tabs) must open a page of src/app – never a 404. Route groups "(ops)", dynamic
// segments "[id]" and catch-alls count; the query string / #anchor of a link is not part of the route.

const APP = join(__dirname, '..', 'src', 'app');

/** Path part of a menu href ("/x?tab=y#z" -> "/x"). */
const menuRoutePath = (href: string) => href.split(/[?#]/)[0] || '/';

/** True when a page route (URL segments, "[id]" / "[...x]" / "[[...x]]" allowed) serves `path`. */
function routeMatches(route: string[], path: string): boolean {
  const ps = path.split('/').filter(Boolean);
  for (let i = 0; i < route.length; i++) {
    const seg = route[i];
    if (seg.startsWith('[[...')) return true; // optional catch-all: zero or more segments
    if (seg.startsWith('[...')) return ps.length > i; // catch-all: one or more
    if (i >= ps.length) return false;
    if (!(seg.startsWith('[') || seg === decodeURIComponent(ps[i]))) return false;
  }
  return ps.length === route.length;
}

/** Route of every page.tsx under src/app, as its URL segments (route groups / parallel slots dropped). */
function pageRoutes(dir = APP, segs: string[] = []): string[][] {
  const out: string[][] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      // Private folders (_x) are not routes; /api has no pages.
      if (name.startsWith('_') || (segs.length === 0 && name === 'api')) continue;
      const grouped = (name.startsWith('(') && name.endsWith(')')) || name.startsWith('@');
      out.push(...pageRoutes(full, grouped ? segs : [...segs, name]));
    } else if (/^page\.(tsx|ts|jsx|js)$/.test(name)) out.push(segs);
  }
  return out;
}

/** Every href of the left panel: screen buttons, menu items, their kids and page tabs (each once). */
function menuHrefs(): { href: string; where: string }[] {
  const out = new Map<string, string>();
  const add = (href: string | undefined, where: string) => { if (href && !out.has(href)) out.set(href, where); };
  for (const [s, m] of Object.entries(SCREENS)) add(m.href, `screen ${s}`);
  for (const r of Object.keys(ROLES) as HubRole[]) for (const s of ROLES[r].screens) add(screenHrefFor([r], s), `screen ${s} (${r})`);
  const visit = (l: NavLeaf | NavNode, where: string) => {
    if (!(l as NavLeaf).head) add(l.href, `${where} › ${l.en}`);
    for (const k of [...(('kids' in l && l.kids) || []), ...(l.tabs ?? [])]) visit(k, `${where} › ${l.en}`);
  };
  for (const [s, nodes] of Object.entries(SUB_NAV)) for (const n of nodes ?? []) visit(n, s);
  for (const [page, tabs] of Object.entries(PAGE_TABS)) for (const t of tabs) if (!t.head) add(t.href, `tabs of ${page} › ${t.en}`);
  return [...out].map(([href, where]) => ({ href, where }));
}

test('route matcher: groups, dynamic segments, catch-alls, query strings', () => {
  assert.equal(menuRoutePath('/stores/traceability?tab=take#list'), '/stores/traceability');
  assert.equal(menuRoutePath('/?tab=dockets'), '/');
  assert.ok(routeMatches(['stores', 'traceability'], '/stores/traceability'));
  assert.ok(routeMatches(['orders', '[id]'], '/orders/531'));
  assert.ok(!routeMatches(['orders', '[id]'], '/orders'));
  assert.ok(routeMatches(['drill', '[...key]'], '/drill/a/b'));
  assert.ok(!routeMatches(['drill', '[...key]'], '/drill'));
  assert.ok(routeMatches(['docs', '[[...slug]]'], '/docs'));
  assert.ok(routeMatches([], '/'));
  assert.ok(!routeMatches(['stores'], '/stores/traceability'));
});

/** Capabilities a page file asks with pageRequires('…') (a role without one gets notFound() = 404). */
function pageCaps(route: string[]): string[] {
  const file = ['tsx', 'ts'].map((x) => join(APP, ...routeDir(route), `page.${x}`)).find((f) => existsSync(f));
  if (!file) return [];
  return [...readFileSync(file, 'utf8').matchAll(/pageRequires\('([^']+)'\)/g)].map((m) => m[1]);
}
/** Folder of a route under src/app (route groups found again on disk). */
function routeDir(route: string[], dir = APP, at = 0): string[] {
  if (at === route.length) return [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (!statSync(full).isDirectory()) continue;
    if (name === route[at]) { const rest = routeDir(route, full, at + 1); if (at + 1 === route.length || rest.length) return [name, ...rest]; }
    if (name.startsWith('(') && name.endsWith(')')) { const rest = routeDir(route, full, at); if (rest.length) return [name, ...rest]; }
  }
  return [];
}

/** Links a stored login role sees in its left panel (as HubShell builds it). */
function railHrefs(role: string): string[] {
  const roles = hubRolesOf(role);
  const real = roles[0];
  const out: string[] = [];
  const visit = (l: NavLeaf) => {
    if (l.href && !l.head) out.push(l.href);
    for (const t of l.tabs ?? []) visit(t);
  };
  const rail = railLayout(screensOfRoles(roles), (x) => screenHrefFor(roles, x), SUB_NAV, { admin: real === 'admin' || real === 'management', adminOnly: real === 'admin', roles, main: mainScreensFor(roles) });
  for (const sec of rail) for (const e of sec.entries) {
    if (!e.headless) out.push(screenHrefFor(roles, e.screen));
    for (const n of e.nodes) for (const k of n.kids ?? [n as NavLeaf]) visit(k);
  }
  return [...new Set(out)];
}

test('every link of a role\'s left panel opens for that role (not hidden, not sent home, no 404)', () => {
  const routes = pageRoutes();
  const rules = hiddenModules({});
  // The checker sees a page's pageRequires: Audit trail is logs.view (a Factory / QC / Purchase login would get 404).
  assert.deepEqual(pageCaps(['admin', 'audit']), ['logs.view']);
  const problems: string[] = [];
  for (const role of ['Admin', 'Management', 'User', 'Viewer', 'Execution', 'Production', 'QC', 'Purchase', 'Accounts']) {
    for (const href of railHrefs(role)) {
      const path = menuRoutePath(href);
      const q = new URLSearchParams(href.split('?')[1]?.split('#')[0] ?? '');
      const route = routes.find((r) => routeMatches(r, path));
      if (!route) problems.push(`${role}: ${href} – no page`);
      else for (const c of pageCaps(route)) if (!can(role, c as Capability)) problems.push(`${role}: ${href} – page needs ${c} (404)`);
      if (isHrefHidden(href, rules)) problems.push(`${role}: ${href} – hidden by the spec-only view (404)`);
      const cap = pathCapability(path, q);
      if (cap && !can(role, cap)) problems.push(`${role}: ${href} – needs ${cap} (sent home)`);
      if (!pageInRoleView(role, path)) problems.push(`${role}: ${href} – outside the role view (sent home)`);
      if (!pageInRoleMenu(role, path)) problems.push(`${role}: ${href} – not in the role menu (sent home)`);
      // The search filter agrees with the checks above.
      if (!hrefOpensFor(role, href, rules)) problems.push(`${role}: ${href} – hrefOpensFor false`);
    }
  }
  assert.deepEqual(problems, []);
});

test('page search lists only pages the login can open (Audit trail: Admin / office, not the Factory login)', () => {
  const hits = (role: string, q: string) => searchMenu(q, SCREENS).filter((p) => hrefOpensFor(role, p.href, [])).map((p) => p.href);
  assert.ok(hits('Admin', 'audit').includes('/admin/audit'));
  assert.ok(hits('Management', 'audit trail').includes('/admin/audit'));
  // Satya (Factory) finds "Who entered what" (his own entries) but not the Admin audit trail he cannot open.
  assert.ok(!hits('Production', 'audit trail').includes('/admin/audit'));
  assert.ok(hits('Production', 'who entered').includes('/receive?home=audit'));
  assert.ok(hits('Production', 'traceability').includes('/stores/traceability'));
  assert.ok(hits('Production', 'heat no').includes('/stores/traceability?tab=trail'));
  // A page on the spec-only HIDE list is never a hit.
  assert.equal(hrefOpensFor('Admin', '/stores/traceability?tab=trail', [{ path: '/stores/traceability' }]), false);
  // Guests: only the HIDE list applies (viewing is public).
  assert.ok(hrefOpensFor(null, '/admin/audit', []));
});

test('Purchase login opens Indents › RM purchase plan (was sent home: po.view)', () => {
  for (const h of ['/planning/purchase', '/planning/purchase?x=rating']) assert.ok(hrefOpensFor('Purchase', h, []), h);
  assert.ok(can('Purchase', 'purchasePlan.view') && can('User', 'purchasePlan.view') && can('Accounts', 'purchasePlan.view'));
  assert.ok(!can('Production', 'purchasePlan.view') && !can('QC', 'purchasePlan.view'));
});

test('every left-panel link opens an existing page (no 404)', () => {
  const routes = pageRoutes();
  assert.ok(routes.length > 50, 'pages found under src/app');
  const links = menuHrefs();
  // The two links of backlog 3.2 are in the menu and resolve.
  for (const h of ['/stores/traceability', '/admin/audit', '/receive?home=audit']) assert.ok(links.some((l) => l.href === h), `${h} in the menu`);
  const broken = links.filter((l) => !routes.some((r) => routeMatches(r, menuRoutePath(l.href)))).map((l) => `${l.href}  (${l.where})`);
  assert.deepEqual(broken, []);
});

test('Purchase login sees its purchase section only, no client order page (Puja 12-12-2026)', () => {
  for (const p of ['/purchase/home', '/purchase/section', '/planning/indent', '/my-tasks']) assert.ok(pageInRoleMenu('Purchase', p), p);
  for (const p of ['/orders', '/orders/2', '/home']) assert.ok(!pageInRoleMenu('Purchase', p), p);
  assert.ok(pageInRoleMenu('User', '/orders/2') && pageInRoleMenu('Production', '/orders/2') && pageInRoleMenu('User+Purchase', '/orders/2'));
});
