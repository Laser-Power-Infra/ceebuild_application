/**
 * Role definitions shared by proxy.ts, route handlers and the NextAuth config.
 * Sessions themselves are handled by NextAuth (see ./options.ts).
 */

// LEGACY (custom cookie auth, replaced by NextAuth on 2026-11-17). Kept for reference only; not used.
// The role helpers further down are still live.
// /**
//  * Signed session cookie helpers.
//  *
//  * Edge-runtime safe (Web Crypto only) so they can be used from proxy.ts
//  * as well as from route handlers. The token is `base64url(json).base64url(hmac)`
//  * signed with HMAC-SHA256 using AUTH_SECRET.
//  *
//  * The token only proves "this browser logged in as user X with role R at time T".
//  * Route handlers re-check the user against the database (active flag +
//  * sessionVersion) via getSessionUser() in ./server.ts.
//  */
//
// export const SESSION_COOKIE = 'ceebuild_session';
// export const SESSION_TTL_SECONDS = 12 * 60 * 60; // 12 hours

// Accounts (02-12-2026): the accountant's own login – Accounts area (banking, payment plan, statutory) + billing.
// Purchase (Puja 05-12-2026): the purchaser – Purchase section only (indents, enquiries, Tally PO + annexure, follow-up), no client money.
// Six roles (Puja 05-12-2026): Accounts, Marketing / Execution (Execution), Management, Factory (Production), QC,
// Purchase; Admin above them. User / Viewer stay for existing office logins.
// Costing (Puja 07-12-2026): add-on right "Costing access" – cost calculation is seen only by Admin, Management and the
// logins given this tick (Tanmay, Arpan). It is held together with the person's department role ("User+Costing").
// Access on approval (Puja 24-12-2026): a new sign-up is 'Pending' (no screen, no data) until an Admin gives it its roles;
// 'ReadOnly' is an add-on held with the roles ("Purchase+ReadOnly"): the login sees its screens but cannot save.
export const ROLES = ['Admin', 'User', 'Viewer', 'Production', 'Accounts', 'Purchase', 'Management', 'Execution', 'QC', 'Costing', 'FactoryView', 'ReadOnly', 'Pending'] as const;
/** One role, or several held by one login joined with "+" (e.g. "Accounts+Execution"; Admin is never combined). */
export type Role = (typeof ROLES)[number];
/** Roles a login may hold together (Puja 05-12-2026: "one login can hold more than one role"). */
export const COMBINABLE_ROLES = ['Management', 'Accounts', 'Execution', 'Production', 'QC', 'Purchase', 'User', 'Viewer', 'Costing', 'ReadOnly'] as const;
/** Display name of a role (Production = Factory; Execution = the old Marketing / Execution, now Office). */
export const ROLE_LABEL: Record<string, string> = { Production: 'Factory', Execution: 'Office (was Marketing / Execution)', User: 'Office', Viewer: 'Office (view only)', Costing: 'Costing access (cost calculation)', FactoryView: 'Factory (view only)', ReadOnly: 'Read only (can view, cannot save)', Pending: 'Waiting for access' };
/** Roles offered when giving a login its roles – seven roles (Puja 06-12-2026): Execution is no longer given. */
export const OFFERED_ROLES = ['Admin', 'User', 'Viewer', 'Production', 'FactoryView', 'QC', 'Purchase', 'Accounts', 'Management', 'Costing', 'ReadOnly'] as const;
/** Seven roles (Puja 06-12-2026): Marketing / Execution merged into Office – "Execution" becomes "User". */
export function mergedOfficeRole(role: string): string {
  const parts = roleParts(role);
  if (!parts.includes('Execution')) return role;
  return joinRoles(parts.map((p) => (p === 'Execution' ? 'User' : p)));
}

/** The single roles in a role value ("Accounts+Execution" -> ['Accounts', 'Execution']). */
export function roleParts(role: string | null | undefined): string[] {
  return String(role ?? '')
    .split('+')
    .map((r) => r.trim())
    .filter(Boolean);
}

export function isRole(value: unknown): value is Role {
  if (typeof value !== 'string') return false;
  const parts = roleParts(value);
  if (!parts.length || new Set(parts).size !== parts.length) return false;
  // 'ReadOnly' is only an add-on: alone it gives no screen.
  if (parts.length === 1) return parts[0] !== 'ReadOnly' && (ROLES as readonly string[]).includes(parts[0]);
  return parts.every((p) => (COMBINABLE_ROLES as readonly string[]).includes(p)) && parts.some((p) => p !== 'ReadOnly');
}

/** New login waiting for an Admin to give it its roles (Puja 24-12-2026): sees only /access-pending. */
export function isPendingRole(role: string | null | undefined): boolean {
  return roleParts(role).includes('Pending');
}

/** Login given read-only access (add-on 'ReadOnly', or the old 'Viewer' alone): every save is refused. */
export function isReadOnlyRole(role: string | null | undefined): boolean {
  const parts = roleParts(role);
  return parts.includes('ReadOnly') || (parts.length === 1 && parts[0] === 'Viewer');
}

/** Join roles into one stored value (sorted in the ROLES order, Admin alone). */
export function joinRoles(parts: string[]): string {
  const uniq = [...new Set(parts.map((p) => p.trim()).filter(Boolean))];
  if (uniq.includes('Admin')) return 'Admin';
  return uniq.sort((a, b) => ROLES.indexOf(a as Role) - ROLES.indexOf(b as Role)).join('+');
}

/**
 * Admin rights (Puja 06-12-2026: "at admin level only Minmoy stays, Puja goes into the mgt access tab … practically Puja
 * is admin and management"): a Management login holds every Admin right; only its menu differs.
 */
export function isAdminRole(role: string | null | undefined): boolean {
  return roleParts(role).some((r) => r === 'Admin' || r === 'Management');
}

/** True when the login holds any of `wanted` (Management counts as Admin). */
export function hasAnyRole(role: string | null | undefined, wanted: readonly string[]): boolean {
  const parts = roleParts(role);
  return parts.some((r) => wanted.includes(r)) || (wanted.includes('Admin') && parts.includes('Management'));
}

// export interface SessionPayload {
//   uid: number; // users.id
//   u: string; // username
//   r: Role; // role at login time
//   sv: number; // users.session_version at login time
//   exp: number; // unix seconds
// }
//
// const encoder = new TextEncoder();
// const decoder = new TextDecoder();
//
// function base64UrlEncode(bytes: Uint8Array): string {
//   let bin = '';
//   for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
//   return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
// }
//
// function base64UrlDecode(str: string): Uint8Array {
//   const b64 = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
//   const bin = atob(b64);
//   const out = new Uint8Array(bin.length);
//   for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
//   return out;
// }
//
// function getSecret(): string {
//   const secret = process.env.AUTH_SECRET;
//   if (!secret || secret.length < 32) {
//     throw new Error('AUTH_SECRET is missing or shorter than 32 characters. Set it in .env (see .env.example).');
//   }
//   return secret;
// }
//
// let cachedKey: { secret: string; key: CryptoKey } | null = null;
//
// async function getKey(): Promise<CryptoKey> {
//   const secret = getSecret();
//   if (cachedKey && cachedKey.secret === secret) return cachedKey.key;
//   const key = await crypto.subtle.importKey(
//     'raw',
//     encoder.encode(secret),
//     { name: 'HMAC', hash: 'SHA-256' },
//     false,
//     ['sign', 'verify']
//   );
//   cachedKey = { secret, key };
//   return key;
// }
//
// export async function createSessionToken(
//   data: Omit<SessionPayload, 'exp'>,
//   ttlSeconds: number = SESSION_TTL_SECONDS
// ): Promise<string> {
//   const payload: SessionPayload = { ...data, exp: Math.floor(Date.now() / 1000) + ttlSeconds };
//   const body = base64UrlEncode(encoder.encode(JSON.stringify(payload)));
//   const sig = await crypto.subtle.sign('HMAC', await getKey(), encoder.encode(body));
//   return `${body}.${base64UrlEncode(new Uint8Array(sig))}`;
// }
//
// /** Returns the payload if the signature is valid and the token has not expired, otherwise null. */
// export async function verifySessionToken(token: string | undefined | null): Promise<SessionPayload | null> {
//   if (!token) return null;
//   const parts = token.split('.');
//   if (parts.length !== 2) return null;
//   const [body, sig] = parts;
//   try {
//     const sigBytes = base64UrlDecode(sig);
//     const ok = await crypto.subtle.verify(
//       'HMAC',
//       await getKey(),
//       sigBytes as unknown as ArrayBuffer,
//       encoder.encode(body)
//     );
//     if (!ok) return null;
//     const payload = JSON.parse(decoder.decode(base64UrlDecode(body))) as SessionPayload;
//     if (
//       typeof payload.uid !== 'number' ||
//       typeof payload.u !== 'string' ||
//       !isRole(payload.r) ||
//       typeof payload.sv !== 'number' ||
//       typeof payload.exp !== 'number'
//     ) {
//       return null;
//     }
//     if (payload.exp < Math.floor(Date.now() / 1000)) return null;
//     return payload;
//   } catch {
//     return null;
//   }
// }
//
// /** Cookie options shared by login/logout. Set COOKIE_SECURE=true once the app is served over HTTPS. */
// export function sessionCookieOptions(maxAgeSeconds: number = SESSION_TTL_SECONDS) {
//   return {
//     httpOnly: true,
//     sameSite: 'lax' as const,
//     secure: process.env.COOKIE_SECURE === 'true',
//     path: '/',
//     maxAge: maxAgeSeconds,
//   };
// }
