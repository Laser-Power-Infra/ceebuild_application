import { hubRolesOf, ROLES, SCREENS, screenHrefFor, screensOfRoles, type HubRole, type HubScreen } from './hub';
import { PAGE_TABS, railLayout, SUB_NAV, type NavLeaf } from './hubNav';
import { can, pageInRoleView, pathCapability } from '@/lib/auth/permissions';
import { isHrefHidden, type HiddenRule } from '@/lib/moduleVisibility';

/**
 * Role permissions in step with the menus (Puja 06-12-2026, seven roles): a role opens only the pages of its own menu
 * (plus the record pages those lists open); Admin and Management open everything. Client-safe and pure: used by
 * src/proxy.ts (pages only – API reads and server actions keep their own capability checks) and by the tests.
 */

/** Pages every signed-in role may open (own account, tasks, search, prints / links of one record). */
export const COMMON_PAGES = [
  // Puja 06-12-2026: the workflow explainer is for every role.
  '/my-tasks', '/workflow', '/change-password', '/account', '/search', '/assistant', '/fix', '/login', '/signup', '/_module-hidden',
  '/approve', '/client-report', '/vendor-ack', '/qa-form', '/job-card', '/qc-print', '/machine-card', '/nomination-print', '/maintenance-print', '/cutting-sheet',
  // List behind a tile (/drill/<key>): the page checks the tile source's own capability (Puja 06-12-2026 tile rule).
  '/drill',
  // Record page of an order: opened from every role's lists (money / PO tabs follow the capabilities).
  '/orders',
];

/** Record / detail pages behind a screen's lists (not menu items themselves). */
export const SCREEN_DETAIL_PAGES: Partial<Record<HubScreen, string[]>> = {
  home: ['/home', '/overview', '/approvals', '/action-plans'],
  enquiry: ['/costing', '/dockets', '/quotation', '/items', '/iteam-table', '/admin/customers', '/drawings'],
  order: ['/orders', '/drawings', '/planning/approvals', '/planning/indent/approve', '/home/pending-orders', '/client-reports'],
  // '/quality/tc': Mill TC upload opened from RM inward (the QC lab menu is the QC role's, Puja 06-12-2026).
  receive: ['/receive', '/factory', '/production', '/planning', '/stores', '/stock', '/purchase', '/attendance', '/admin/people', '/admin/machines', '/drawings', '/plan', '/assets', '/inspection', '/quality/tc'],
  quality: ['/quality', '/factory/lab', '/factory/lot-test-manual', '/production/qa-checks', '/production/ncr', '/production/instruments', '/inspection'],
  inspection: ['/inspection', '/factory/qc', '/production/qc', '/quality/inspectors', '/execution'],
  dispatch: ['/execution', '/logistics'],
  purchase: ['/purchase', '/planning/indent', '/planning/purchase', '/admin/vendors', '/factory/stores', '/quality/tc'],
  money: ['/accounts', '/finance', '/billing', '/dispatch', '/money'],
};

const VIEW_ONLY_COMMON = ['/my-tasks', '/workflow', '/change-password', '/account', '/login', '/_module-hidden', '/job-card', '/machine-card', '/maintenance-print', '/cutting-sheet'];
const VIEW_ONLY_DETAIL = ['/receive', '/factory', '/production', '/planning', '/stores', '/stock', '/drawings', '/plan', '/assets', '/admin/machines'];

const pathOf = (href: string) => href.split('?')[0] || '/';
const ALL_ACCESS = (roles: HubRole[]) => roles.includes('admin') || roles.includes('management');

/** Path prefixes (and exact paths) the shell roles may open; null = everything (Admin / Management). */
export function menuPagesFor(roles: HubRole[]): { prefixes: string[]; exact: string[] } | null {
  if (ALL_ACCESS(roles)) return null;
  const screens = screensOfRoles(roles);
  // Purchase only (Puja 12-12-2026, rule 240): the purchase login sees its purchase section only – no client order page
  // (/orders/<id>, incl. ?tab=indent); indents are tracked by the indent no. on the purchase screens.
  // Factory view only (Puja 25-12-2026): factory pages, no order page, no client papers, people list or purchase.
  const viewOnly = roles.every((r) => r === 'factoryView');
  const purchaseOnly = roles.every((r) => r === 'purchase');
  const prefixes = new Set<string>(COMMON_PAGES.filter((p) => !(purchaseOnly && p === '/orders') && !(viewOnly && !VIEW_ONLY_COMMON.includes(p))));
  const exact = new Set<string>();
  const add = (href: string) => {
    const p = pathOf(href);
    if (p === '/') exact.add('/');
    else prefixes.add(p);
  };
  for (const s of screens) {
    const href = screenHrefFor(roles, s);
    add(href);
    // "Today" as My tasks (Purchase): not the cockpit pages behind the Home screen.
    if (href !== SCREENS[s].href) continue;
    for (const m of SCREENS[s].match ?? []) add(m);
    for (const d of SCREEN_DETAIL_PAGES[s] ?? []) if (!viewOnly || VIEW_ONLY_DETAIL.includes(d)) add(d);
  }
  const visit = (l: NavLeaf) => {
    if (l.href && !l.head) add(l.href);
    for (const t of l.tabs ?? []) visit(t);
    for (const t of l.href ? PAGE_TABS[l.href] ?? [] : []) if (t.href && !t.head) add(t.href);
  };
  for (const sec of railLayout(screens, (x) => screenHrefFor(roles, x), SUB_NAV, { roles })) {
    for (const e of sec.entries) for (const n of e.nodes) for (const k of n.kids ?? [n as NavLeaf]) visit(k);
  }
  return { prefixes: [...prefixes], exact: [...exact] };
}

/** True when a login with `role` (users.role, "A+B" allowed) may open page `pathname` by its menu. */
export function pageInRoleMenu(role: string | null | undefined, pathname: string): boolean {
  if (!role) return true; // guests: viewing is public (src/proxy.ts)
  // Cash vouchers are money, not factory work: never on the view-only factory login.
  if (role === 'FactoryView' && pathname.startsWith('/factory/cash-voucher')) return false;
  const allowed = menuPagesFor(hubRolesOf(role));
  if (!allowed) return true;
  if (allowed.exact.includes(pathname)) return true;
  return allowed.prefixes.some((p) => pathname === p || pathname.startsWith(p + '/'));
}

/**
 * True when a login may open a menu link (backlog 3.2, Puja 08/09-12-2026): the proxy would neither answer 404 (page
 * on the spec-only HIDE list, `hidden` = hiddenRules()) nor send the login home (capability, role view, role menu).
 * Page search hits use it so a role is never shown a page it cannot open. Guests: only the HIDE list applies.
 */
export function hrefOpensFor(role: string | null | undefined, href: string, hidden: HiddenRule[] = []): boolean {
  if (isHrefHidden(href, hidden)) return false;
  if (!role || role === 'Guest') return true;
  const [path, query] = href.split('#')[0].split('?');
  const p = path || '/';
  const cap = pathCapability(p, new URLSearchParams(query ?? ''));
  if (cap && !can(role, cap)) return false;
  return pageInRoleView(role, p) && pageInRoleMenu(role, p);
}

/** Home page of each shell role (its first screen). */
export const roleHome = (r: HubRole) => SCREENS[ROLES[r].home].href;
