/**
 * Server-side auth helpers for route handlers (Node runtime).
 *
 * proxy.ts already rejects writes without a NextAuth session, but the
 * handlers re-check the user in the database so that disabling a user, changing
 * their role or resetting their password takes effect immediately.
 */
import { cache } from 'react';
import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { prisma } from '@/lib/prisma';
import { authOptions } from './options';
import { hasAnyRole, isRole, type Role } from './session';
// LEGACY (custom cookie auth, replaced by NextAuth on 2026-11-17):
// import { cookies } from 'next/headers';
// import { SESSION_COOKIE, verifySessionToken, isRole, type Role } from './session';

export interface AuthUser {
  id: number;
  username: string;
  name: string;
  role: Role;
  /** Signed in with a temporary password: only /change-password works until it is changed. */
  mustChangePassword?: boolean;
}

async function loadSessionUser(): Promise<AuthUser | null> {
  // LEGACY (custom cookie auth, replaced by NextAuth on 2026-11-17):
  // const cookieStore = await cookies();
  // const payload = await verifySessionToken(cookieStore.get(SESSION_COOKIE)?.value);
  // if (!payload) return null;
  //
  // const user = await prisma.user.findUnique({ where: { id: payload.uid } });
  // if (!user || !user.isActive || user.sessionVersion !== payload.sv || !isRole(user.role)) return null;
  const session = await getServerSession(authOptions);
  if (!session?.user) return null;

  const user = await prisma.user.findUnique({ where: { id: session.user.id } });
  if (!user || !user.isActive || user.sessionVersion !== session.user.sv || !isRole(user.role)) return null;

  return { id: user.id, username: user.username, name: user.name, role: user.role, mustChangePassword: user.mustChangePassword };
}

/**
 * Signed-in user, looked up once per page request (speed 23-12-2026): the layout, the page, currentRole() and the
 * shell all ask, and each ask was a session decode + a users-table round trip to Neon. React's cache() keeps the
 * answer for one server render only; route handlers and server actions still read it fresh on every call.
 */
export const getSessionUser = cache(loadSessionUser);

type AuthResult = { user: AuthUser; error?: undefined } | { user?: undefined; error: NextResponse };

/**
 * Usage in a route handler:
 *   const auth = await requireUser(['Admin']);
 *   if (auth.error) return auth.error;
 *   auth.user ...
 */
export async function requireUser(allowedRoles?: Role[]): Promise<AuthResult> {
  let user: AuthUser | null;
  try {
    user = await getSessionUser();
  } catch (err) {
    console.error('[auth] session lookup failed:', err);
    return { error: NextResponse.json({ error: 'Authentication service unavailable' }, { status: 503 }) };
  }
  if (!user) {
    return { error: NextResponse.json({ error: 'Not authenticated' }, { status: 401 }) };
  }
  if (user.mustChangePassword) {
    return { error: NextResponse.json({ error: 'Change your temporary password first (/change-password).' }, { status: 403 }) };
  }
  if (allowedRoles && !hasAnyRole(user.role, allowedRoles)) {
    return {
      error: NextResponse.json(
        { error: `Forbidden: requires role ${allowedRoles.join(' or ')}` },
        { status: 403 }
      ),
    };
  }
  return { user };
}

/** Roles allowed to create / edit records. Viewers are read-only; Production edits only the shop-floor
 *  records that pass rolesWith(...) from ./permissions. */
export const EDITOR_ROLES: Role[] = ['Admin', 'User', 'Execution'];
/** Roles allowed to delete records and manage master dropdowns. */
export const ADMIN_ROLES: Role[] = ['Admin'];

/** Attribution fields to spread into prisma.editLog.create({ data }). */
export function auditUser(user: AuthUser) {
  return { userId: user.id, userName: `${user.name} (${user.username})` };
}

/** Keep only whitelisted keys from a request body (prevents writing id/createdAt/etc.). */
export function pickFields<T extends string>(body: Record<string, unknown>, allowed: readonly T[]) {
  const out: Partial<Record<T, unknown>> = {};
  for (const key of allowed) {
    if (Object.prototype.hasOwnProperty.call(body, key)) out[key] = body[key];
  }
  return out;
}
