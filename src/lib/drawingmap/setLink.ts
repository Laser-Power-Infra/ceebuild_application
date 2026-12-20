import { createHmac, timingSafeEqual } from 'node:crypto';

// Puja 20-12-2026 ("direct view link … 2nd token"): a no-login link to ONE order's drawing set PDF, signed with
// AUTH_SECRET (no table), valid DRAWING_SET_LINK_DAYS days. Token = <orderId>.<expiry epoch s>.<hmac>.
export const DRAWING_SET_LINK_DAYS = 7;

function sign(orderId: number, exp: number, secret: string): string {
  return createHmac('sha256', secret).update(`drawing-set|${orderId}|${exp}`).digest('base64url').slice(0, 32);
}

export function makeDrawingSetToken(orderId: number, secret: string, now = Date.now(), days = DRAWING_SET_LINK_DAYS): string {
  const exp = Math.floor(now / 1000) + days * 86400;
  return `${orderId}.${exp}.${sign(orderId, exp, secret)}`;
}

/** Order id of a valid, unexpired token, else null. */
export function orderForDrawingSetToken(token: string, secret: string, now = Date.now()): number | null {
  const m = /^(\d{1,9})\.(\d{9,11})\.([A-Za-z0-9_-]{32})$/.exec(token ?? '');
  if (!m || !secret) return null;
  const orderId = Number(m[1]);
  const exp = Number(m[2]);
  if (exp * 1000 < now) return null;
  const want = Buffer.from(sign(orderId, exp, secret));
  const got = Buffer.from(m[3]);
  return want.length === got.length && timingSafeEqual(want, got) ? orderId : null;
}
