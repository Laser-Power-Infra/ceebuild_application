import 'server-only';
import { prisma } from '@/lib/prisma';
import { decryptSecret, parseVaultKey } from '@/lib/admin/vault';
import { verifyTotp } from '@/lib/admin/totp';

/**
 * 2-step check inside the credentials sign-in (src/lib/auth/options.ts). Fails OPEN only when the
 * user_security table is missing (migration not applied yet) so login never breaks; once a user has
 * enabled 2-step, a missing VAULT_KEY or a wrong code refuses the sign-in.
 *  - 'ok'      no 2-step for this user, or the code is right
 *  - 'needed'  2-step is on and no code was given
 *  - 'wrong'   the code is wrong (or the secret cannot be read)
 */
export async function checkTwoStep(userId: number, code: string | undefined | null): Promise<'ok' | 'needed' | 'wrong'> {
  let row: { totp_enabled: boolean; totp_secret_enc: string | null } | undefined;
  try {
    const rows = await prisma.$queryRaw<{ totp_enabled: boolean; totp_secret_enc: string | null }[]>`
      SELECT totp_enabled, totp_secret_enc FROM user_security WHERE user_id = ${userId}`;
    row = rows[0];
  } catch {
    return 'ok'; // table not there yet
  }
  if (!row?.totp_enabled || !row.totp_secret_enc) return 'ok';
  const c = String(code ?? '').trim();
  if (!c) return 'needed';
  const key = parseVaultKey(process.env.VAULT_KEY);
  if (!key) return 'wrong';
  try {
    return verifyTotp(decryptSecret(row.totp_secret_enc, key), c) ? 'ok' : 'wrong';
  } catch {
    return 'wrong';
  }
}

/** Login event for the usage report; never blocks or breaks the sign-in. */
export async function recordLoginEvent(userId: number, device: string | null, ip: string | null) {
  try {
    await prisma.$executeRaw`INSERT INTO user_activity (user_id, kind, device, ip) VALUES (${userId}, 'LOGIN', ${device}, ${ip})`;
  } catch {
    /* table missing / DB hiccup: ignore */
  }
}
