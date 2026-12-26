import 'server-only';
import { cache } from 'react';
import { cookies } from 'next/headers';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import type { AuthUser } from '@/lib/auth/server';
import type { MenuData } from './hubNav';
import { LANG_COOKIE, VIEW_AS_COOKIE, hubRoleOf, hubRolesOf, isLang, ROLES, screensOfRoles, type HubRole, type HubScreen, type Lang } from './hub';

/** The user's saved language (user_ui_prefs), null when not saved or the table is not there yet. */
async function loadSavedLang(userId: number): Promise<Lang | null> {
  try {
    const rows = await prisma.$queryRaw<{ lang: string }[]>(Prisma.sql`SELECT lang FROM user_ui_prefs WHERE user_id = ${userId}`);
    return isLang(rows[0]?.lang) ? (rows[0].lang as Lang) : null;
  } catch {
    return null; // migration 20261204120000_user_ui_prefs not applied yet
  }
}
/** Once per page request (speed 23-12-2026: layout and page both ask; each ask was a DB round trip to Neon). */
export const savedLang = cache(loadSavedLang);
export async function saveLang(userId: number, lang: Lang): Promise<boolean> {
  try {
    await prisma.$executeRaw(Prisma.sql`INSERT INTO user_ui_prefs (user_id, lang, updated_at) VALUES (${userId}, ${lang}, now())
      ON CONFLICT (user_id) DO UPDATE SET lang = EXCLUDED.lang, updated_at = now()`);
    return true;
  } catch {
    return false;
  }
}
export async function logGuideDone(userId: number | null, screen: string): Promise<void> {
  try {
    await prisma.$executeRaw(Prisma.sql`INSERT INTO user_guide_log (user_id, screen) VALUES (${userId}, ${screen.slice(0, 40)})`);
  } catch {}
}

/** Default language per role when the user has not picked one (App Preview: Satya's screens in Hindi). */
const ROLE_LANG: Record<HubRole, Lang> = { admin: 'en', office: 'en', production: 'hi', factoryView: 'hi', accounts: 'en', purchase: 'en', management: 'en', qc: 'hi' };

export interface HubContext {
  lang: Lang;
  /** Shell role shown (Admin may preview another role's menu with the view-as switch). */
  role: HubRole;
  realRole: HubRole;
  /** Screens of the left panel: every role the login holds (several roles = their menus together, each link once). */
  screens: HubScreen[];
  /** Data sets known to be empty (menu items hidden until there is data, Fix 25). */
  empty?: MenuData[];
  /** Menu pages set Band for this login on /dev/access (Puja 24-12-2026): left out of the menu. */
  hidden?: string[];
}

/** Menu data sets that are empty now (Fix 25: stores item master). A failed read = not empty (items shown). */
export async function emptyMenuData(): Promise<MenuData[]> {
  const out: MenuData[] = [];
  const stores = await prisma.storeItem.count().catch(() => null);
  if (stores === 0) out.push('stores');
  return out;
}

/** Language (saved > cookie > role default) and shell role for the current request. */
export async function hubContext(user: AuthUser | null): Promise<HubContext> {
  const jar = await cookies();
  const realRole = hubRoleOf(user?.role);
  const cookieLang = jar.get(LANG_COOKIE)?.value;
  const saved = user ? await savedLang(user.id) : null;
  const lang: Lang = saved ?? (isLang(cookieLang) ? cookieLang : ROLE_LANG[realRole]);
  const va = jar.get(VIEW_AS_COOKIE)?.value as HubRole | undefined;
  const role: HubRole = realRole === 'admin' && va && va in ROLES ? va : realRole;
  const screens = role === realRole ? screensOfRoles(hubRolesOf(user?.role)) : ROLES[role].screens;
  // Page access (Puja 24-12-2026): from the sign-in token, no database read.
  let hidden: string[] = [];
  if (user && role === realRole) {
    try {
      const { getServerSession } = await import('next-auth');
      const { authOptions } = await import('@/lib/auth/options');
      const pa = (await getServerSession(authOptions))?.user?.pa ?? {};
      hidden = Object.keys(pa).filter((k) => pa[k] === 'n');
    } catch {
      hidden = [];
    }
  }
  return { lang, role, realRole, screens, hidden };
}

/** Language only (screens call this to label in the user's language). */
export async function hubLang(user: AuthUser | null): Promise<Lang> {
  return (await hubContext(user)).lang;
}
