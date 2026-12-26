/**
 * Page access per person (Puja 24-12-2026, like the Armouring dashboard's /dev/access): for every menu page a login may
 * open by its role, the Admin decides Band (hidden) / Read (open, no save) / Write. The role stays the ceiling: a page the
 * role cannot open stays closed (change the role for that). Only the differences from the role are stored
 * (page_access); no row = the role's own access, so everybody keeps today's access until someone changes it.
 *
 * Pure (client-safe): used by src/proxy.ts, the menu, /dev/access and tests.
 */
import { ROLES, screenHrefFor } from '@/lib/ui/hub';
import { PAGE_TABS, railLayout, SUB_NAV, type NavLeaf } from '@/lib/ui/hubNav';
import { pageInRoleMenu } from '@/lib/ui/menuAccess';
import { can, pageInRoleView, pathCapability } from './permissions';
import { isReadOnlyRole, roleParts } from './session';

/** The developer login (Puja 24-12-2026): codes the app; keeps Admin and every page. Puja stays Admin. */
export const DEVELOPER_EMAILS = ['minmoy.dholey@laserpowerinfra.com'];
export const isDeveloperEmail = (email: string | null | undefined) => !!email && DEVELOPER_EMAILS.includes(email.trim().toLowerCase());

export type Level = 'none' | 'read' | 'write';
export const LEVELS: readonly Level[] = ['none', 'read', 'write'];
export const LEVEL_LABEL: Record<Level, string> = { none: 'Band (hidden)', read: 'Read', write: 'Write' };
export const isLevel = (v: unknown): v is Level => v === 'none' || v === 'read' || v === 'write';

export interface AccessPage { key: string; label: string }
export interface AccessSection { key: string; label: string; pages: AccessPage[] }

const pathOf = (href: string) => href.split('#')[0].split('?')[0] || '/';
// Pages that are never closed for a person: own account, sign-in, the waiting screen.
const ALWAYS_OPEN = ['/dev/access', '/admin/users', '/change-password', '/account', '/login', '/signup', '/access-pending', '/my-tasks', '/search'];

let catalogue: AccessSection[] | null = null;
/** Every menu page, by left-panel section, in menu order (the Admin's full menu; one entry per path). */
export function accessSections(): AccessSection[] {
  if (catalogue) return catalogue;
  const roles = ['admin'] as const;
  const seen = new Set<string>();
  const out: AccessSection[] = [];
  for (const sec of railLayout([...ROLES.admin.screens], (x) => screenHrefFor([...roles], x), SUB_NAV, { admin: true, adminOnly: true, roles: [...roles] })) {
    const pages: AccessPage[] = [];
    const add = (label: string, href: string | undefined) => {
      if (!href) return;
      const key = pathOf(href);
      if (key === '/' || seen.has(key) || ALWAYS_OPEN.includes(key)) return;
      seen.add(key);
      pages.push({ key, label });
    };
    const visit = (l: NavLeaf) => {
      if (!l.head) add(l.en, l.href);
      for (const t of l.tabs ?? []) visit(t);
      for (const t of l.href ? PAGE_TABS[l.href] ?? [] : []) if (!t.head) add(`${l.en} › ${t.en}`, t.href);
    };
    for (const e of sec.entries) for (const n of e.nodes) for (const k of n.kids ?? [n as NavLeaf]) visit(k);
    if (pages.length) out.push({ key: sec.key, label: sec.en, pages });
  }
  catalogue = out;
  return out;
}

export const accessPageKeys = () => accessSections().flatMap((s) => s.pages.map((p) => p.key));
export const isAccessPage = (key: string) => accessPageKeys().includes(key);

/** The menu page a URL belongs to: the longest page path that holds it (/factory/stock/deleted = Factory › Stock). */
export function pageKeyOf(pathname: string): string | null {
  let best: string | null = null;
  for (const k of accessPageKeys()) if ((pathname === k || pathname.startsWith(`${k}/`)) && (!best || k.length > best.length)) best = k;
  return best;
}

/** What the role alone gives on a page: closed if the role cannot open it, read for a read-only login, else write. */
export function roleLevel(role: string | null | undefined, key: string): Level {
  if (!role || roleParts(role).includes('Pending')) return 'none';
  const cap = pathCapability(key, new URLSearchParams());
  if (cap && !can(role, cap)) return 'none';
  if (!pageInRoleView(role, key) || !pageInRoleMenu(role, key)) return 'none';
  return isReadOnlyRole(role) || roleParts(role).includes('FactoryView') ? 'read' : 'write';
}

const RANK: Record<Level, number> = { none: 0, read: 1, write: 2 };
/** The person's level on a page: their own setting, never above what the role gives. */
export function effectiveLevel(role: string | null | undefined, key: string, own: Record<string, Level>): Level {
  const r = roleLevel(role, key);
  const o = own[key];
  return o && RANK[o] < RANK[r] ? o : r;
}

/**
 * The person's settings that narrow the role (sent in the sign-in token, read by src/proxy.ts): page -> 'n' (hidden)
 * or 'r' (read only). Settings equal to or above the role are dropped (the role decides there).
 */
export function restrictionsFor(role: string | null | undefined, own: Record<string, Level>): Record<string, 'n' | 'r'> {
  const out: Record<string, 'n' | 'r'> = {};
  for (const [k, lv] of Object.entries(own)) {
    if (!isAccessPage(k)) continue;
    const eff = effectiveLevel(role, k, own);
    if (RANK[eff] < RANK[roleLevel(role, k)]) out[k] = eff === 'none' ? 'n' : 'r';
    void lv;
  }
  return out;
}

/** What src/proxy.ts does with a request: 'hide' = page closed, 'readonly' = a save on a read-only page, else 'ok'. */
export function checkRequest(restrict: Record<string, 'n' | 'r'> | null | undefined, pathname: string, isWrite: boolean): 'ok' | 'hide' | 'readonly' {
  if (!restrict || !Object.keys(restrict).length) return 'ok';
  const key = pageKeyOf(pathname);
  if (!key) return 'ok';
  const r = restrict[key];
  if (r === 'n') return 'hide';
  if (r === 'r' && isWrite) return 'readonly';
  return 'ok';
}

/** How a person signs in, from their last login record ("Google sign-in", Cloudflare Google, else password). */
export function signInMethod(device: string | null | undefined): 'Google' | 'Password' | null {
  if (device == null) return null;
  return /google/i.test(device) ? 'Google' : 'Password';
}

/** How an account was made, from its first edit-log source. */
export function createdVia(source: string | null | undefined): string {
  if (!source) return 'Admin / earlier';
  if (/cloudflare/i.test(source)) return 'Google (office link)';
  if (/google/i.test(source)) return 'Google';
  if (/sign-up/i.test(source)) return 'Password sign-up';
  return source;
}
