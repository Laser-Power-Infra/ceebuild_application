import { isAdminRole } from '@/lib/auth/session';
import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { decryptSecret, encryptSecret, vaultKeyFromEnv, VaultKeyMissing } from '@/lib/admin/vault';
import { generateTotpSecret, otpauthUri, verifyTotp } from '@/lib/admin/totp';
import { qrSvg } from '@/lib/qr';
import { logEdit } from '@/modules/registers/server/parse';
import { getSettings } from './settings';

// 2-step login (TOTP) for the signed-in user. Enrol: a pending secret is stored encrypted (enabled = false);
// confirming with a valid code enables it. The credentials sign-in then asks for the code (src/lib/auth/options.ts).

const keyOrUserError = () => {
  try {
    return vaultKeyFromEnv();
  } catch (e) {
    if (e instanceof VaultKeyMissing) throw new UserError('2-step login is not available yet: VAULT_KEY is not set on the server.');
    throw e;
  }
};

export async function myTwoStep(user: AuthUser) {
  const [sec, s] = await Promise.all([prisma.userSecurity.findUnique({ where: { userId: user.id } }), getSettings()]);
  return { enabled: sec?.totpEnabled ?? false, required: (sec?.twoStepRequired ?? false) || (s.TWO_STEP_ENFORCED === 'true' && isAdminRole(user.role)), enforced: s.TWO_STEP_ENFORCED === 'true' };
}

export async function startTwoStep(user: AuthUser) {
  const key = keyOrUserError();
  const sec = await prisma.userSecurity.findUnique({ where: { userId: user.id } });
  if (sec?.totpEnabled) throw new UserError('2-step is already on. Turn it off first to enrol a new phone.');
  const secret = generateTotpSecret();
  await prisma.userSecurity.upsert({ where: { userId: user.id }, create: { userId: user.id, totpSecretEnc: encryptSecret(secret, key) }, update: { totpSecretEnc: encryptSecret(secret, key), totpEnabled: false } });
  const uri = otpauthUri(secret, user.username);
  return { secret, qr: qrSvg(uri, 200) };
}

export async function confirmTwoStep(user: AuthUser, code: unknown) {
  const key = keyOrUserError();
  const sec = await prisma.userSecurity.findUnique({ where: { userId: user.id } });
  if (!sec?.totpSecretEnc) throw new UserError('Start the enrolment first.');
  if (!verifyTotp(decryptSecret(sec.totpSecretEnc, key), String(code ?? ''))) throw new UserError('That code is not right. Check the phone time and try the newest code.');
  await prisma.$transaction(async (tx) => {
    await tx.userSecurity.update({ where: { userId: user.id }, data: { totpEnabled: true, totpEnabledAt: new Date() } });
    await logEdit(tx, user, 'user_security', user.id, 'totp', 'off', 'on');
  });
}

export async function disableTwoStep(user: AuthUser, code: unknown) {
  const key = keyOrUserError();
  const sec = await prisma.userSecurity.findUnique({ where: { userId: user.id } });
  if (!sec?.totpEnabled || !sec.totpSecretEnc) throw new UserError('2-step is not on.');
  if (!verifyTotp(decryptSecret(sec.totpSecretEnc, key), String(code ?? ''))) throw new UserError('That code is not right.');
  const { required } = await myTwoStep(user);
  if (required) throw new UserError('2-step is required for your account; an Admin can reset it if you changed phones.');
  await prisma.$transaction(async (tx) => {
    await tx.userSecurity.update({ where: { userId: user.id }, data: { totpEnabled: false, totpSecretEnc: null, totpEnabledAt: null } });
    await logEdit(tx, user, 'user_security', user.id, 'totp', 'on', 'off');
  });
}
