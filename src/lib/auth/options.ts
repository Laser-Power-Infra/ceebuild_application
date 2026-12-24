/**
 * NextAuth configuration (Credentials provider against the existing `users` table).
 *
 * Sessions are a signed JWT cookie (12 h). Route handlers still re-check the user in the
 * database via getSessionUser() in ./server.ts, so disabling a user or changing their
 * role/password takes effect immediately.
 */
import type { NextAuthOptions } from 'next-auth';
import type { Provider } from 'next-auth/providers/index';
import CredentialsProvider from 'next-auth/providers/credentials';
import GoogleProvider from 'next-auth/providers/google';
import { prisma } from '@/lib/prisma';
import { DB_UNAVAILABLE_CODE, DB_UNAVAILABLE_MSG, isTransientDbError } from '@/lib/db/transient';

/** A database restart / recovery during sign-in shows "Database restarting" (login page retries), never the raw Prisma error. */
async function dbGuard<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (isTransientDbError(e)) {
      console.warn('[auth] database unavailable during sign-in:', String((e as Error)?.message ?? e).split(/\r?\n/).filter(Boolean).pop());
      throw new Error(DB_UNAVAILABLE_MSG);
    }
    throw e;
  }
}
import { verifyPassword, getDummyHash, hashPassword, generatePassword } from './password';
import { isRole, type Role } from './session';
import { CF_ACCESS_ENABLED, verifyCloudflareAccessJwt } from './cloudflareAccess';
import { checkTwoStep, recordLoginEvent } from './twoStepLogin';
import { TWO_STEP_NEEDED, TWO_STEP_WRONG } from '@/lib/admin/totp';
import { parseDevice } from '@/lib/admin/usage';

// "Sign in with Google" is on only when both are set (Google Cloud OAuth client, redirect URI
// <NEXTAUTH_URL>/api/auth/callback/google). Any verified Google account may sign in (outside
// domains too, like the open /signup); a new email gets a User-role account. Optional
// GOOGLE_ALLOWED_DOMAINS="a.com,b.com" limits Google and Cloudflare Access sign-in to those domains.
const GOOGLE_ENABLED = Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
const GOOGLE_ALLOWED_DOMAINS = (process.env.GOOGLE_ALLOWED_DOMAINS || '')
  .split(',')
  .map((d) => d.trim().toLowerCase().replace(/^@/, ''))
  .filter(Boolean);

/** True for any email when no domain list is set; else only for the listed domains (exact match). */
export function isAllowedSsoEmail(email: string) {
  const at = email.lastIndexOf('@');
  if (at < 1) return false;
  if (!GOOGLE_ALLOWED_DOMAINS.length) return true;
  return GOOGLE_ALLOWED_DOMAINS.includes(email.slice(at + 1).trim().toLowerCase());
}

/**
 * Finds the dashboard user for a verified Google / Cloudflare email, creating a User-role account
 * on first use (same policy as /signup). Returns null when the account exists but is disabled.
 */
async function findOrCreateGoogleUser(email: string, name: string, source = 'Google sign-in') {
  const existing =
    (await prisma.user.findUnique({ where: { email } })) ?? (await prisma.user.findUnique({ where: { username: email } }));
  if (existing) return existing.isActive && isRole(existing.role) ? existing : null;

  // Google accounts get a random password nobody knows; an admin can set one with `users -- set-password`.
  const user = await prisma.user.create({
    data: { username: email, email, name: name || email, role: 'Pending', passwordHash: await hashPassword(generatePassword(32)) },
  });
  await prisma.editLog.create({
    data: {
      tableName: 'users',
      recordId: user.id,
      fieldName: 'ALL_FIELDS',
      oldValue: 'NONE (New Record)',
      newValue: JSON.stringify({ email, name: user.name, role: user.role, source }),
      userId: user.id,
      userName: `${user.name} (${email})`,
    },
  });
  return user;
}

declare module 'next-auth' {
  interface User {
    username: string;
    role: Role;
    sv: number;
    /** users.must_change_password at sign-in: src/proxy.ts sends the user to /change-password. */
    mcp?: boolean;
  }
  interface Session {
    user: { id: number; username: string; name: string; role: Role; sv: number; pa?: Record<string, 'n' | 'r'> };
  }
}

/** Page access settings for the token (empty if they cannot be read: the role alone then decides). */
async function pageRestrictions(userId: number, role: string): Promise<Record<string, 'n' | 'r'>> {
  try {
    const { restrictionsForUser } = await import('@/modules/admin/server/pageAccess');
    return await restrictionsForUser(userId, role);
  } catch {
    return {};
  }
}

declare module 'next-auth/jwt' {
  interface JWT {
    uid: number;
    username: string;
    role: Role;
    sv: number; // users.session_version at login time
    mcp?: boolean; // users.must_change_password at login time
    /** Page access (Puja 24-12-2026, /dev/access): pages narrowed below the role, page -> 'n' hidden / 'r' read only. */
    pa?: Record<string, 'n' | 'r'>;
  }
}

// Simple in-memory throttle: max 10 failed attempts per (ip+username) per 15 minutes.
// Good enough for a single-instance LAN deployment; resets on restart.
const WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILURES = 10;
const failures = new Map<string, { count: number; first: number }>();

function isThrottled(key: string) {
  const entry = failures.get(key);
  if (!entry) return false;
  if (Date.now() - entry.first > WINDOW_MS) {
    failures.delete(key);
    return false;
  }
  return entry.count >= MAX_FAILURES;
}

function recordFailure(key: string) {
  const entry = failures.get(key);
  if (!entry || Date.now() - entry.first > WINDOW_MS) failures.set(key, { count: 1, first: Date.now() });
  else entry.count += 1;
}

const providers: Provider[] = [
    CredentialsProvider({
      name: 'Username and password',
      credentials: {
        email: { label: 'Email', type: 'email' },
        password: { label: 'Password', type: 'password' },
        // 2-step code (only for users who turned on 2-step, /account/two-step)
        otp: { label: '2-step code', type: 'text' },
      },
      // Thrown messages are shown on the login page (signIn() returns them as `error`).
      async authorize(credentials, req) {
        return dbGuard(async () => {
        const email = (credentials?.email || '').trim().toLowerCase();
        const password = credentials?.password || '';
        if (!email || !password) throw new Error('User ID and password are required.');

        const headers = (req?.headers || {}) as Record<string, string | undefined>;
        const ip = (headers['x-forwarded-for'] || '').split(',')[0].trim() || headers['x-real-ip'] || 'local';
        const key = `${ip}|${email}`;
        if (isThrottled(key)) throw new Error('Too many failed attempts. Try again in 15 minutes.');

        // shortcut: accounts created before email login have no email yet, so a value without "@"
        // is looked up as the old username. Drop this once every user has an email (users -- list).
        const user = await prisma.user.findUnique({ where: email.includes('@') ? { email } : { username: email } });
        // Always run a hash comparison so response time does not reveal whether the user exists.
        const valid = await verifyPassword(password, user?.passwordHash || (await getDummyHash()));

        if (!user || !valid || !user.isActive || !isRole(user.role)) {
          recordFailure(key);
          throw new Error('Invalid user ID or password.');
        }

        // 2-step (admin panel 02-12-2026): users with TOTP on must give the code; the login page then shows the field.
        const step = await checkTwoStep(user.id, (credentials as { otp?: string } | undefined)?.otp);
        if (step === 'needed') throw new Error(TWO_STEP_NEEDED);
        if (step === 'wrong') {
          recordFailure(key);
          throw new Error(TWO_STEP_WRONG);
        }

        failures.delete(key);
        await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
        await recordLoginEvent(user.id, parseDevice(headers['user-agent']), ip);

        return { id: String(user.id), name: user.name, username: user.username, role: user.role, sv: user.sessionVersion, mcp: user.mustChangePassword };
        });
      },
    }),
];

// Silent sign-in for people already logged in at Cloudflare Access (see ./cloudflareAccess.ts).
// The browser calls signIn('cloudflare-access') with no fields; the proof is the signed header.
if (CF_ACCESS_ENABLED) {
  providers.push(
    CredentialsProvider({
      id: 'cloudflare-access',
      name: 'Cloudflare Access',
      credentials: {},
      async authorize(_credentials, req) {
        return dbGuard(async () => {
        const headers = (req?.headers || {}) as Record<string, string | undefined>;
        const email = await verifyCloudflareAccessJwt(headers['cf-access-jwt-assertion']).catch((err) => {
          console.error('[auth] Cloudflare Access check failed:', err);
          return null;
        });
        if (!email) return null;
        // Cloudflare may let other Google accounts through (its policy is separate); the dashboard does not.
        if (!isAllowedSsoEmail(email)) {
          console.warn('[auth] Cloudflare Access sign-in refused for outside domain:', email.split('@')[1]);
          return null;
        }
        const user = await findOrCreateGoogleUser(email, email.split('@')[0], 'Cloudflare Access (Google) sign-in');
        if (!user) throw new Error('This account is disabled. Contact the administrator.');
        await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
        await recordLoginEvent(user.id, `Google (office link) · ${parseDevice(headers['user-agent']) ?? ''}`.trim(), (headers['x-forwarded-for'] || '').split(',')[0].trim() || null);
        return { id: String(user.id), name: user.name, username: user.username, role: user.role as Role, sv: user.sessionVersion, mcp: user.mustChangePassword };
        });
      },
    })
  );
}

if (GOOGLE_ENABLED) {
  providers.push(
    GoogleProvider({
      clientId: process.env.GOOGLE_CLIENT_ID!,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET!,
      authorization: { params: { prompt: 'select_account' } },
    })
  );
}

export const authOptions: NextAuthOptions = {
  secret: process.env.AUTH_SECRET,
  // The same app is used over HTTPS (ceebuild.gmdalui.co.in) AND plain HTTP on the LAN (192.168.1.190:6011).
  // NEXTAUTH_URL is https, which would make next-auth use __Secure-/__Host- cookies that a browser drops
  // over http, so LAN login failed. Plain cookie names work on both (src/proxy.ts reads the same name).
  useSecureCookies: false,
  // Minmoy 08-12-2026: stay signed in until Logout – 30-day session, renewed while the app is used.
  session: { strategy: 'jwt', maxAge: 30 * 24 * 60 * 60, updateAge: 60 * 60 },
  pages: { signIn: '/login', error: '/login' },
  providers,
  callbacks: {
    async signIn({ account, profile }) {
      if (account?.provider !== 'google') return true;
      try {
        return await googleSignIn(profile);
      } catch (e) {
        if (isTransientDbError(e)) return `/login?error=${DB_UNAVAILABLE_CODE}`;
        throw e;
      }
    },
    async jwt({ token, user, account }) {
      if (account?.provider === 'google') {
        // `user` is the Google profile here; swap in the dashboard user (signIn above made sure it exists).
        const dbUser = await dbGuard(() => prisma.user.findUnique({ where: { email: (token.email || '').toLowerCase() } }));
        if (dbUser) {
          token.uid = dbUser.id;
          token.username = dbUser.username;
          token.role = dbUser.role as Role;
          token.sv = dbUser.sessionVersion;
          token.mcp = dbUser.mustChangePassword;
          token.name = dbUser.name;
          token.pa = await pageRestrictions(dbUser.id, dbUser.role);
        }
        return token;
      }
      if (user) {
        token.uid = Number(user.id);
        token.username = user.username;
        token.role = user.role;
        token.sv = user.sv;
        token.mcp = user.mcp === true;
        token.pa = await pageRestrictions(Number(user.id), user.role);
      }
      return token;
    },
    session({ session, token }) {
      session.user = { id: token.uid, username: token.username, name: token.name || '', role: token.role, sv: token.sv, pa: token.pa ?? {} };
      return session;
    },
  },
};

/** Google sign-in check (was inline in the signIn callback). */
async function googleSignIn(profile: unknown): Promise<string | true> {
    const p = profile as { email?: string; email_verified?: boolean; name?: string } | undefined;
    const email = (p?.email || '').trim().toLowerCase();
    if (!email || p?.email_verified !== true) return '/login?error=GoogleUnverified';
    if (!isAllowedSsoEmail(email)) return '/login?error=GoogleDomain';
    const user = await findOrCreateGoogleUser(email, (p?.name || '').trim());
    if (!user) return '/login?error=AccountDisabled';
    await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
    await recordLoginEvent(user.id, 'Google sign-in', null);
    return true;
}

