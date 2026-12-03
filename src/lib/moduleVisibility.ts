/**
 * Spec-only view (03-12-2026): only the screens asked for in Puja's guidelines (UI templates rev 1, final design
 * reference, M14 mails / specs, process-and-decisions, CHANGELOG mail entries) are shown; the rest is HIDDEN –
 * never deleted. Full list with the source of every KEEP / HIDE: docs/module-visibility.md.
 *
 * Switches (read at request time on the server, so editing .env.production + container restart is enough):
 *   CEEBUILD_SPEC_ONLY     on when unset; "false" / "0" / "off" / "no" shows everything as before.
 *   CEEBUILD_SHOW_MODULES  comma list of route prefixes to show anyway while spec-only is on (e.g. "/production/daily/old").
 *
 * Only the UI is hidden: menu / admin-index / in-page links disappear and a direct page visit answers 404
 * (src/proxy.ts). /api/*, n8n endpoints, scheduler jobs, server actions and print / PDF routes are never blocked.
 * Pure module (no server imports): the sidebar (client) uses the matching helpers with the list the server passes.
 */

/** One hidden route: `exact` = only that path; otherwise the path and everything under it. */
export interface HiddenRule {
  path: string;
  exact?: boolean;
}

export interface HiddenModule extends HiddenRule {
  label: string;
  reason: string;
}

/** The HIDE list (spec-only view). Add a route here + a row in docs/module-visibility.md. */
export const HIDDEN_MODULES: HiddenModule[] = [
  {
    path: '/production',
    exact: true,
    label: 'Daily Production',
    reason: 'Pre-mail list (19-11-2026) duplicated by Production Entry List & Excel (/production/daily/list); not in any UI template / mail.',
  },
  {
    path: '/production/daily/old',
    label: 'Earlier daily entries (old order-first entry)',
    reason: 'Superseded by Production Entry (Puja build guide 01-12-2026: "replaces the order-first daily entry screen"); legacy screen.',
  },
  // Strict pass (03-12-2026, user: "UI templates only"): screens not in the UI templates rev 1 (24 screens +
  // app_status_checked_02_12 built list) and not needed by a kept flow.
  { path: '/planning/register', label: 'Planning Register (migrated)', reason: 'Old sheet register (migration view); not in UI templates rev 1.' },
  { path: '/planning/legacy-files', label: 'Legacy Drawings & Job Cards', reason: 'Old files view; not in UI templates rev 1.' },
  { path: '/admin/legacy', label: 'Legacy Data (past sheets)', reason: 'Old sheet data view; not in UI templates rev 1 ADM-00.' },
  { path: '/factory/lab', label: 'Lab Basics Checklist', reason: 'QA-01 Lab & instruments is /quality/lab; this older checklist is not in UI templates rev 1.' },
  { path: '/assistant/whats-new', label: "What's new (release notes)", reason: 'Not in UI templates rev 1 (BOT-01 is the chat widget).' },
  { path: '/logs', label: 'Old audit log page', reason: 'Audit log is a tab on the dashboard and /admin/audit; old stand-alone page not in UI templates rev 1.' },
];

const OFF_VALUES = new Set(['false', '0', 'off', 'no']);

/** CEEBUILD_SPEC_ONLY: on unless explicitly false / 0 / off / no (any case, spaces ignored). */
export function parseSpecOnly(value: string | undefined | null): boolean {
  if (value == null) return true;
  const v = value.trim().toLowerCase();
  if (!v) return true;
  return !OFF_VALUES.has(v);
}

/** CEEBUILD_SHOW_MODULES: comma list of route prefixes, normalised ("/a/b/", "a/b" -> "/a/b"). */
export function parseShowList(value: string | undefined | null): string[] {
  if (!value) return [];
  return value
    .split(',')
    .map((s) => normalisePath(s.trim()))
    .filter((s) => s && s !== '/');
}

function normalisePath(p: string): string {
  if (!p) return '';
  let s = p.startsWith('/') ? p : '/' + p;
  if (s.length > 1) s = s.replace(/\/+$/, '');
  return s || '/';
}

/** True when `pathname` (no query) falls under the rule. */
export function matchesRule(rule: HiddenRule, pathname: string): boolean {
  const p = normalisePath(pathname);
  if (rule.exact) return p === rule.path;
  return p === rule.path || p.startsWith(rule.path + '/');
}

/** A hidden module is shown again when a force-show prefix covers it (same prefix rule). */
function forceShown(rule: HiddenRule, show: string[]): boolean {
  return show.some((s) => rule.path === s || rule.path.startsWith(s + '/'));
}

type Env = Record<string, string | undefined>;

/** Effective HIDE list for this environment (empty when spec-only is off). */
export function hiddenModules(env: Env = process.env, all: HiddenModule[] = HIDDEN_MODULES): HiddenModule[] {
  if (!parseSpecOnly(env['CEEBUILD_SPEC_ONLY'])) return [];
  const show = parseShowList(env['CEEBUILD_SHOW_MODULES']);
  return all.filter((m) => !forceShown(m, show));
}

/** Serialisable rules for the client (sidebar). */
export function hiddenRules(env: Env = process.env): HiddenRule[] {
  return hiddenModules(env).map(({ path, exact }) => (exact ? { path, exact } : { path }));
}

/** True when a page path is hidden. Never true for /api/* (data flows keep working). */
export function isPathHidden(pathname: string, rules: HiddenRule[]): boolean {
  if (pathname === '/api' || pathname.startsWith('/api/')) return false;
  return rules.some((r) => matchesRule(r, pathname));
}

/** Same for a link href ("/x?tab=y#z" -> "/x"). External / empty hrefs are never hidden. */
export function isHrefHidden(href: string, rules: HiddenRule[]): boolean {
  if (!href || !href.startsWith('/')) return false;
  return isPathHidden(href.split(/[?#]/)[0] || '/', rules);
}

/** Server helper: is this route visible right now (env read at request time)? */
export function isRouteVisible(pathname: string, env: Env = process.env): boolean {
  return !isPathHidden(pathname, hiddenModules(env));
}

/** Drop hidden entries (by href) from nav groups; groups left empty are dropped. */
export function filterNavGroups<I extends { href: string }, G extends { items: I[] }>(groups: G[], rules: HiddenRule[]): G[] {
  if (!rules.length) return groups;
  return groups.map((g) => ({ ...g, items: g.items.filter((i) => !isHrefHidden(i.href, rules)) })).filter((g) => g.items.length > 0);
}

/** Drop hidden entries from any flat link list (admin index, tiles). */
export function filterLinks<T extends { href: string }>(links: T[], rules: HiddenRule[]): T[] {
  if (!rules.length) return links;
  return links.filter((l) => !isHrefHidden(l.href, rules));
}
