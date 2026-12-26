import { NextResponse, type NextRequest } from 'next/server';
import { getToken } from 'next-auth/jwt';
import { can, homeForRole, landingFor, pageInRoleView, pathCapability } from '@/lib/auth/permissions';
import { pageInRoleMenu } from '@/lib/ui/menuAccess';
import { isPendingRole, isReadOnlyRole } from '@/lib/auth/session';
import { checkRequest } from '@/lib/auth/pageAccess';
import { isPublicPath } from '@/lib/auth/publicPaths';
import { hiddenModules, isPathHidden } from '@/lib/moduleVisibility';

/**
 * Gatekeeper. Every page, file and API read needs a sign-in (Puja 16-12-2026); open without one: src/lib/auth/publicPaths.ts.
 *
 *  - Page without a session   -> /login?next=<page>; API or server action -> 401.
 *  - Writes (POST/PUT/PATCH/DELETE) without a NextAuth session -> 401.
 *  - Cross-origin writes      -> 403 (basic CSRF protection on top of SameSite=Lax).
 *  - Viewer role              -> read-only (no POST/PUT/PATCH/DELETE).
 *  - DELETE + master-values writes -> Admin only.
 *
 * Route handlers re-validate the user against the database (see src/lib/auth/server.ts).
 */

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function jsonError(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

export async function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const method = req.method.toUpperCase();

  // NextAuth's own endpoints (sign-in, sign-out, session) do their own CSRF checks.
  if (pathname.startsWith('/api/auth/')) return NextResponse.next();
  // n8n endpoints check their own API key (src/lib/n8n.ts).
  if (pathname.startsWith('/api/n8n/')) return NextResponse.next();
  // Vendor acknowledgement link (no login): the route checks the random token of one notice.
  if (pathname.startsWith('/api/vendor-ack/')) return NextResponse.next();

  // Spec-only view (CEEBUILD_SPEC_ONLY, src/lib/moduleVisibility.ts): a page outside Puja's guidelines answers 404.
  // Pages only (GET / HEAD, no server action): /api/*, n8n, server actions and prints are never blocked.
  if (!pathname.startsWith('/api/') && SAFE_METHODS.has(method) && !req.headers.get('next-action') && isPathHidden(pathname, hiddenModules(), req.nextUrl.searchParams.get('tab'))) {
    return NextResponse.rewrite(new URL('/_module-hidden', req.url));
  }

  // secureCookie: false = the plain cookie name set by authOptions.useSecureCookies (LAN http + https).
  const session = await getToken({ req, secret: process.env.AUTH_SECRET, secureCookie: false });

  // Sign-in for everything else (Puja 16-12-2026).
  if (!session && !isPublicPath(pathname)) {
    if (pathname.startsWith('/api/') || !SAFE_METHODS.has(method)) return jsonError('Not signed in. Please sign in again.', 401);
    const login = new URL('/login', req.url);
    login.searchParams.set('next', pathname + req.nextUrl.search);
    return NextResponse.redirect(login);
  }

  // Access on approval (Puja 24-12-2026): a login still 'Pending' sees only the "waiting for access" screen – no menu,
  // no page, no data, no save – until an Admin gives it its roles in Admin › Users.
  if (session && isPendingRole(session.role as string) && !isPublicPath(pathname) && pathname !== '/access-pending') {
    if (pathname.startsWith('/api/') || !SAFE_METHODS.has(method) || req.headers.get('next-action')) return jsonError('Your account is waiting for access. Please contact the Admin.', 403);
    return NextResponse.redirect(new URL('/access-pending', req.url));
  }

  // App start (App Preview 03-12-2026): a plain "/" (after sign-in) opens the role's home screen in the new UI.
  // "/?tab=…" (dockets, terms, logs, master) stays the dockets dashboard.
  if (pathname === '/' && SAFE_METHODS.has(method) && !req.nextUrl.searchParams.has('tab') && !req.headers.get('next-action')) {
    const role = (session?.role as string | undefined) ?? '';
    const home = landingFor(role);
    return NextResponse.redirect(new URL(home, req.url));
  }

  // No redirect away from /login or /signup when a cookie exists: the cookie may be stale (user
  // disabled, password/role changed, cookie from another server), and the user must be able to
  // sign in again. Pages decide "signed in" with the database check in getSessionUser().

  // Forced password change (temporary password): every page goes to /change-password until it is changed.
  // Server actions and API writes are refused by requireUser() (database check), so only GET pages here.
  if (session?.mcp && !pathname.startsWith('/api/') && SAFE_METHODS.has(method) && pathname !== '/change-password') {
    return NextResponse.redirect(new URL('/change-password', req.url));
  }

  // Role rules for whole pages / API reads (src/lib/auth/permissions.ts), e.g. Production has no quotation,
  // costing, billing or audit log.
  if (session?.role) {
    const cap = pathCapability(pathname, req.nextUrl.searchParams);
    if (cap && !can(session.role, cap)) {
      if (pathname.startsWith('/api/')) return jsonError('Forbidden for your role', 403);
      return NextResponse.redirect(new URL(homeForRole(session.role as string), req.url));
    }
    // Role views (Puja 01-12-2026): Production works in Factory + Quality only (no Home cockpit / Control Tower).
    if (!pathname.startsWith('/api/') && SAFE_METHODS.has(method) && !pageInRoleView(session.role as string, pathname)) {
      return NextResponse.redirect(new URL(homeForRole(session.role as string), req.url));
    }
    // Seven roles (Puja 06-12-2026): a role opens only the pages of its menu (Admin / Management everything). Pages
    // only – server actions (next-action) and API reads keep their capability checks.
    if (!pathname.startsWith('/api/') && SAFE_METHODS.has(method) && !req.headers.get('next-action') && !pageInRoleMenu(session.role as string, pathname)) {
      const home = homeForRole(session.role as string);
      if (pathname !== home) return NextResponse.redirect(new URL(`${home}?denied=${encodeURIComponent(pathname)}`, req.url));
    }
  }

  // Page access per person (Puja 24-12-2026, /dev/access): a page set Band is closed, a Read page refuses saves
  // (a server action posts to its page's URL).
  if (session?.pa) {
    const isWrite = !SAFE_METHODS.has(method) || !!req.headers.get('next-action');
    const verdict = checkRequest(session.pa as Record<string, 'n' | 'r'>, pathname, isWrite);
    if (verdict === 'readonly') return jsonError('This page is view only for you. Ask the Admin for write access.', 403);
    if (verdict === 'hide') {
      if (pathname.startsWith('/api/') || isWrite) return jsonError('You do not have access to this page. Ask the Admin.', 403);
      const home = homeForRole(session.role as string);
      if (pathname !== home) return NextResponse.redirect(new URL(`${home}?denied=${encodeURIComponent(pathname)}`, req.url));
    }
  }

  // Reads: signed in (or a public path) by now.
  if (!pathname.startsWith('/api/') || SAFE_METHODS.has(method)) return NextResponse.next();

  if (!session) return jsonError('Not authenticated', 401);

  // CSRF: browsers always send Origin on cross-site POST/PUT/DELETE.
  const origin = req.headers.get('origin');
  if (origin) {
    const host = req.headers.get('x-forwarded-host') || req.headers.get('host');
    let originHost = '';
    try {
      originHost = new URL(origin).host;
    } catch {
      /* invalid origin header */
    }
    if (!host || originHost !== host) return jsonError('Cross-origin request blocked', 403);
  }

  // "Ask about this" (POST /api/ai/explain/ask) only reads: open to every signed-in role, Viewer included.
  // The usage beacon (admin panel 02-12-2026) only records the Viewer's own page views / activity.
  // Read only (Viewer, or the 'ReadOnly' add-on given in Admin › Users, Puja 24-12-2026): screens open, every save refused.
  if ((isReadOnlyRole(session.role as string) || session.role === 'FactoryView') && pathname !== '/api/ai/explain/ask' && pathname !== '/api/usage/beacon' && pathname !== '/change-password') return jsonError('Forbidden: your account is read-only', 403);
  if (method === 'DELETE' && session.role !== 'Admin') return jsonError('Forbidden: only Admin can delete', 403);
  if (pathname.startsWith('/api/master-values') && session.role !== 'Admin') {
    return jsonError('Forbidden: only Admin can change master dropdowns', 403);
  }

  return NextResponse.next();
}

export const config = {
  // Everything except Next.js internals and static files in /public; the second entry keeps /api files with an image
  // name (attachments/<key>.png) under the sign-in too.
  // /api/n8n/* is left out: n8n calls it with its own API key (checked in the route), and its PO
  // payloads (base64 files) are larger than the proxy body limit.
  matcher: ['/((?!api/n8n/|_next/static|_next/image|favicon\\.ico|icon\\.png|ceebuild-logo\\.png|.*\\.(?:png|jpg|jpeg|gif|svg|ico|webp|woff2?)$).*)', '/api/((?!n8n/).*)'],
};

// LEGACY (custom cookie auth, replaced by NextAuth on 2026-11-17). Kept for reference only; not used.
// The old gate required a login for every page and API route.
//
// import { SESSION_COOKIE, verifySessionToken, type SessionPayload } from '@/lib/auth/session';
//
// const PUBLIC_PATHS = new Set<string>(['/login', '/api/auth/login', '/api/health']);
//
// export async function middleware(req: NextRequest) {
//   const { pathname, search } = req.nextUrl;
//   const isApi = pathname.startsWith('/api/');
//   const method = req.method.toUpperCase();
//
//   let session: SessionPayload | null;
//   try {
//     session = await verifySessionToken(req.cookies.get(SESSION_COOKIE)?.value);
//   } catch (err) {
//     // AUTH_SECRET not configured: fail closed.
//     console.error('[auth] ', err);
//     return isApi
//       ? jsonError('Server authentication is not configured (AUTH_SECRET).', 500)
//       : new NextResponse('Server authentication is not configured (AUTH_SECRET). Contact the administrator.', {
//           status: 500,
//         });
//   }
//
//   if (PUBLIC_PATHS.has(pathname)) {
//     if (pathname === '/login' && session) {
//       return NextResponse.redirect(new URL('/', req.url));
//     }
//     return NextResponse.next();
//   }
//
//   if (!session) {
//     if (isApi) return jsonError('Not authenticated', 401);
//     const loginUrl = new URL('/login', req.url);
//     const next = pathname + search;
//     if (next && next !== '/') loginUrl.searchParams.set('next', next);
//     const res = NextResponse.redirect(loginUrl);
//     // Clear an expired / tampered cookie, if any.
//     if (req.cookies.get(SESSION_COOKIE)) res.cookies.delete(SESSION_COOKIE);
//     return res;
//   }
//
//   if (isApi && !SAFE_METHODS.has(method)) {
//     // CSRF origin check (unchanged, see above)
//
//     if (pathname !== '/api/auth/logout') {
//       if (session.r === 'Viewer') return jsonError('Forbidden: your account is read-only', 403);
//       if (method === 'DELETE' && session.r !== 'Admin') return jsonError('Forbidden: only Admin can delete', 403);
//       if (pathname.startsWith('/api/master-values') && session.r !== 'Admin') {
//         return jsonError('Forbidden: only Admin can change master dropdowns', 403);
//       }
//     }
//   }
//
//   return NextResponse.next();
// }
