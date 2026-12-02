import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * 2-step login (spec 7D "2-step for admins and accountant"): RFC 6238 TOTP (SHA-1, 6 digits, 30 s),
 * compatible with Google / Microsoft Authenticator. No extra dependency (node:crypto only).
 */

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(s: string): Buffer {
  const clean = s.toUpperCase().replace(/[\s=-]/g, '');
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const i = B32.indexOf(ch);
    if (i < 0) throw new Error('Invalid base32');
    value = (value << 5) | i;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export const generateTotpSecret = () => base32Encode(randomBytes(20));

/** HOTP code for a counter (RFC 4226). */
export function hotp(secretB32: string, counter: number, digits = 6): string {
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const h = createHmac('sha1', base32Decode(secretB32)).update(buf).digest();
  const off = h[h.length - 1] & 15;
  const bin = ((h[off] & 127) << 24) | (h[off + 1] << 16) | (h[off + 2] << 8) | h[off + 3];
  return String(bin % 10 ** digits).padStart(digits, '0');
}

export const totp = (secretB32: string, nowMs = Date.now(), step = 30) => hotp(secretB32, Math.floor(nowMs / 1000 / step));

/** True when `code` matches the current step or one step either side (clock drift). */
export function verifyTotp(secretB32: string, code: string, nowMs = Date.now(), window = 1): boolean {
  const c = String(code ?? '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(c)) return false;
  const counter = Math.floor(nowMs / 1000 / 30);
  for (let w = -window; w <= window; w++) {
    const want = hotp(secretB32, counter + w);
    if (timingSafeEqual(Buffer.from(want), Buffer.from(c))) return true;
  }
  return false;
}

/** otpauth:// URI for the authenticator app (shown as a QR code + the key for manual entry). */
export function otpauthUri(secretB32: string, account: string, issuer = 'Ceebuild'): string {
  const label = encodeURIComponent(`${issuer}:${account}`);
  return `otpauth://totp/${label}?secret=${secretB32}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
}

/** Message the credentials provider throws when the code is needed; the login page shows the code field on it. */
export const TWO_STEP_NEEDED = 'Enter the 6-digit 2-step code from your authenticator app.';
export const TWO_STEP_WRONG = 'Wrong or expired 2-step code.';
