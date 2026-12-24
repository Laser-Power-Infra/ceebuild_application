import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { isRole, isAdminRole } from '@/lib/auth/session';
import { accessSections, createdVia, isDeveloperEmail, effectiveLevel, isAccessPage, isLevel, restrictionsFor, roleLevel, signInMethod, type Level } from '@/lib/auth/pageAccess';
import { logEdit } from '@/modules/registers/server/parse';

/** A login's own page settings (page_access rows). */
export async function ownLevels(userId: number): Promise<Record<string, Level>> {
  const rows = await prisma.$queryRaw<{ page: string; level: string }[]>`SELECT page, level FROM page_access WHERE user_id = ${userId}`;
  return Object.fromEntries(rows.filter((r) => isLevel(r.level)).map((r) => [r.page, r.level as Level]));
}

/** What narrows this login's role (token at sign-in, menu). Empty when the table is not there yet. */
export async function restrictionsForUser(userId: number, role: string | null | undefined): Promise<Record<string, 'n' | 'r'>> {
  try {
    return restrictionsFor(role, await ownLevels(userId));
  } catch {
    return {};
  }
}

export interface AccessUserRow {
  id: number;
  name: string;
  email: string | null;
  role: string;
  isActive: boolean;
  lastLoginAt: Date | null;
  /** How the last sign-in was made: Google or Password (null = never signed in). */
  signIn: 'Google' | 'Password' | null;
  createdVia: string;
  /** Pages the person can open / write, of the menu pages. */
  readCount: number;
  writeCount: number;
  changed: number;
  developer: boolean;
}

/** Everybody, with sign-in method and page counts, for /dev/access. */
export async function listAccessUsers(): Promise<{ users: AccessUserRow[]; total: number }> {
  const [users, last, made, own] = await Promise.all([
    prisma.user.findMany({ select: { id: true, name: true, email: true, username: true, role: true, isActive: true, lastLoginAt: true }, orderBy: [{ isActive: 'desc' }, { name: 'asc' }] }),
    prisma.$queryRaw<{ user_id: number; device: string | null }[]>`
      SELECT DISTINCT ON (user_id) user_id, device FROM user_activity WHERE kind = 'LOGIN' ORDER BY user_id, created_at DESC`,
    prisma.$queryRaw<{ record_id: number; new_value: string | null }[]>`
      SELECT DISTINCT ON (record_id) record_id, new_value FROM "edit-logs" WHERE table_name = 'users' AND field_name = 'ALL_FIELDS' ORDER BY record_id, id`,
    prisma.$queryRaw<{ user_id: number; page: string; level: string }[]>`SELECT user_id, page, level FROM page_access`.catch(() => []),
  ]);
  const lastBy = new Map(last.map((r) => [Number(r.user_id), r.device]));
  const madeBy = new Map(made.map((r) => {
    let src: string | null = null;
    try { src = JSON.parse(r.new_value ?? '{}').source ?? null; } catch { /* old row */ }
    return [Number(r.record_id), src];
  }));
  const ownBy = new Map<number, Record<string, Level>>();
  for (const r of own) if (isLevel(r.level)) ownBy.set(Number(r.user_id), { ...(ownBy.get(Number(r.user_id)) ?? {}), [r.page]: r.level });
  const keys = accessSections().flatMap((s) => s.pages.map((p) => p.key));
  return {
    total: keys.length,
    users: users.map((u) => {
      const o = ownBy.get(u.id) ?? {};
      let readCount = 0, writeCount = 0;
      for (const k of keys) {
        const lv = effectiveLevel(u.role, k, o);
        if (lv !== 'none') readCount++;
        if (lv === 'write') writeCount++;
      }
      return {
        id: u.id, name: u.name, email: u.email ?? u.username, role: u.role, isActive: u.isActive, lastLoginAt: u.lastLoginAt,
        // Older office-link (Google) logins were recorded with the browser only: an account made through Google has a
        // random password nobody knows, so it signs in with Google.
        signIn: !lastBy.has(u.id) ? null : /google/i.test(madeBy.get(u.id) ?? '') ? 'Google' : signInMethod(lastBy.get(u.id)),
        createdVia: createdVia(madeBy.get(u.id)),
        readCount, writeCount, changed: Object.keys(restrictionsFor(u.role, o)).length, developer: isDeveloperEmail(u.email ?? u.username),
      };
    }),
  };
}

/** One person: role, and per page what the role gives and what they have now. */
export async function accessDetail(userId: number) {
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, name: true, role: true } });
  if (!u) throw new UserError('This person no longer exists. Reload the list.');
  const own = await ownLevels(userId);
  return {
    id: u.id, name: u.name, role: u.role, own,
    sections: accessSections().map((s) => ({
      key: s.key, label: s.label,
      pages: s.pages.map((p) => ({ key: p.key, label: p.label, max: roleLevel(u.role, p.key), level: effectiveLevel(u.role, p.key, own) })),
    })),
  };
}

const RANK: Record<Level, number> = { none: 0, read: 1, write: 2 };

/**
 * Save one person's role and page levels (Admin only). The role is the ceiling: a level above the role is kept as the
 * role's. Only pages below the role are stored. The person signs in again (session version) so the change applies.
 */
export async function saveAccess(input: { id: number; role: unknown; pages: Record<string, unknown> }, actor: AuthUser) {
  const role = input.role;
  if (!isRole(role)) throw new UserError('Choose a valid role.');
  const before = await prisma.user.findUnique({ where: { id: input.id }, select: { id: true, role: true, email: true, username: true } });
  if (!before) throw new UserError('This person no longer exists. Reload the list.');
  if (before.id === actor.id && !isAdminRole(role)) throw new UserError('You cannot remove your own Admin role.');
  if (isDeveloperEmail(before.email ?? before.username) && (role !== 'Admin' || Object.values(input.pages ?? {}).some((v) => v !== 'write')))
    throw new UserError('The developer login keeps Admin and every page (it builds the app).');
  const rows: { page: string; level: Level }[] = [];
  for (const [page, lv] of Object.entries(input.pages ?? {})) {
    if (!isAccessPage(page) || !isLevel(lv)) continue;
    if (RANK[lv] < RANK[roleLevel(role, page)]) rows.push({ page, level: lv });
  }
  const oldOwn = await ownLevels(input.id);
  const shown = (o: Record<string, Level>) => Object.entries(restrictionsFor(before.role === role ? role : before.role, o)).map(([k, v]) => `${k}:${v === 'n' ? 'hidden' : 'read'}`).sort().join(', ') || 'role access';
  const newOwn = Object.fromEntries(rows.map((r) => [r.page, r.level])) as Record<string, Level>;
  const [oldText, newText] = [shown(oldOwn), Object.entries(restrictionsFor(role, newOwn)).map(([k, v]) => `${k}:${v === 'n' ? 'hidden' : 'read'}`).sort().join(', ') || 'role access'];
  if (before.role === role && oldText === newText) return { changed: false };
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`DELETE FROM page_access WHERE user_id = ${input.id}`;
    for (const r of rows) {
      await tx.$executeRaw`INSERT INTO page_access (user_id, page, level, updated_by) VALUES (${input.id}, ${r.page}, ${r.level}, ${actor.name})`;
    }
    await tx.user.update({ where: { id: input.id }, data: { role, sessionVersion: { increment: 1 } } });
    if (before.role !== role) await logEdit(tx, actor, 'users', input.id, 'role', before.role, role);
    if (oldText !== newText) await logEdit(tx, actor, 'users', input.id, 'page_access', oldText, newText);
  });
  return { changed: true };
}
