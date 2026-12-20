/**
 * What opens without a sign-in (Puja 16-12-2026: login for every page and file). Everything else needs a session.
 * Each entry checks its own key / token, or holds no business data. Pure; tests/publicPaths.test.ts.
 */
const EXACT = new Set(['/login', '/signup', '/api/health', '/api/session-user', '/api/ui/lang']);
const PREFIX = [
  '/api/auth/', // NextAuth sign-in / sign-out
  '/api/n8n/', // own API key
  '/vendor-ack/', // token of one vendor notice
  '/api/vendor-ack/',
  '/approve/', // Puja's approval link (token)
  '/client-report/', // one client's report (token)
  '/drawing-set/', // one order's drawing set PDF (signed, expiring token)
];

export function isPublicPath(pathname: string): boolean {
  const p = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  return EXACT.has(p) || PREFIX.some((x) => pathname.startsWith(x) && pathname.length > x.length);
}
