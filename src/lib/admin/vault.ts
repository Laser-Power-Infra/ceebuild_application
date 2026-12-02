import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/**
 * Encrypted vault field (Puja 01-12-2026, digital assets & access): AES-256-GCM with the key from env
 * VAULT_KEY (32 bytes as 64 hex chars or base64). Stored as `v1:<iv b64>:<tag b64>:<ciphertext b64>`.
 * Used for digital-asset passwords, integration API keys and TOTP secrets. Plain values are never logged,
 * exported or mailed; only the masked form leaves the server unless the vault owner reveals it (logged).
 */

const PREFIX = 'v1';

/** 32-byte key from a hex / base64 string, else null (not configured / wrong length). */
export function parseVaultKey(raw: string | undefined | null): Buffer | null {
  const s = String(raw ?? '').trim().replace(/^["']|["']$/g, '');
  if (!s) return null;
  if (/^[0-9a-fA-F]{64}$/.test(s)) return Buffer.from(s, 'hex');
  try {
    const b = Buffer.from(s, 'base64');
    return b.length === 32 ? b : null;
  } catch {
    return null;
  }
}

export class VaultKeyMissing extends Error {
  constructor() {
    super('VAULT_KEY is not set on the server (32 bytes, hex or base64) – secrets cannot be stored or read.');
  }
}

export function vaultKeyFromEnv(): Buffer {
  const k = parseVaultKey(process.env.VAULT_KEY);
  if (!k) throw new VaultKeyMissing();
  return k;
}

export function encryptSecret(plain: string, key: Buffer): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return [PREFIX, iv.toString('base64'), c.getAuthTag().toString('base64'), ct.toString('base64')].join(':');
}

export function decryptSecret(stored: string, key: Buffer): string {
  const [p, iv, tag, ct] = String(stored).split(':');
  if (p !== PREFIX || !iv || !tag || ct === undefined) throw new Error('Not a vault value');
  const d = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64'));
  d.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([d.update(Buffer.from(ct, 'base64')), d.final()]).toString('utf8');
}

export const isVaultValue = (v: unknown) => typeof v === 'string' && v.startsWith(`${PREFIX}:`);

/** Masked display: "••••••••" (+ last 4 for API keys when given). */
export function maskSecret(hasValue: boolean, last4?: string | null): string {
  if (!hasValue) return '– not set –';
  return last4 ? `••••••••${last4}` : '••••••••';
}

/** Last 4 characters of an API key for the masked display (never more). */
export const last4 = (s: string) => (s.length >= 12 ? s.slice(-4) : '');

/** Comma-separated email list -> lower-case set (VAULT_OWNER_EMAILS, approver settings). */
export function emailList(v: string | null | undefined): string[] {
  return String(v ?? '')
    .split(/[,;\s]+/)
    .map((x) => x.trim().toLowerCase())
    .filter((x) => x.includes('@'));
}

/** Keys that must never appear in an export / mail payload of a digital asset or integration. */
export const SECRET_KEYS = ['passwordEnc', 'password_enc', 'keyEnc', 'key_enc', 'totpSecretEnc', 'totp_secret_enc', 'password'] as const;
/** Copy without any secret field (exports, lists, mails). */
export function stripSecrets<T extends object>(row: T): Omit<T, (typeof SECRET_KEYS)[number]> {
  const out: Record<string, unknown> = { ...(row as Record<string, unknown>) };
  for (const k of SECRET_KEYS) delete out[k];
  return out as Omit<T, (typeof SECRET_KEYS)[number]>;
}
