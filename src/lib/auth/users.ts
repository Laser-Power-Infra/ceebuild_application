import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from './server';
import { generatePassword, hashPassword, verifyPassword, MIN_PASSWORD_LENGTH } from './password';
import { isRole } from './session';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Admin: make a login with a temporary password. The user must change it at first sign-in
 * (users.must_change_password; src/proxy.ts sends them to /change-password).
 * The password is returned once and is not stored in plain text anywhere.
 */
export async function createUserWithTempPassword(name: string, email: string, role: string, actor: AuthUser) {
  const fullName = String(name ?? '').trim().slice(0, 120);
  const mail = String(email ?? '').trim().toLowerCase();
  if (!fullName) throw new UserError('Give the full name.');
  if (mail.length > 254 || !EMAIL_RE.test(mail)) throw new UserError('Give a valid email.');
  if (!isRole(role)) throw new UserError('Choose a valid role.');
  const taken = await prisma.user.findFirst({ where: { OR: [{ email: mail }, { username: mail }] }, select: { id: true } });
  if (taken) throw new UserError(`An account for ${mail} already exists.`);

  const tempPassword = generatePassword(12);
  return prisma.$transaction(async (tx) => {
    const user = await tx.user.create({
      data: { username: mail, email: mail, name: fullName, role, passwordHash: await hashPassword(tempPassword), mustChangePassword: true },
    });
    await tx.editLog.create({
      data: {
        tableName: 'users',
        recordId: user.id,
        fieldName: 'ALL_FIELDS',
        oldValue: 'NONE (New Record)',
        newValue: JSON.stringify({ email: mail, name: fullName, role, mustChangePassword: true }),
        ...auditUser(actor),
      },
    });
    return { id: user.id, username: mail, tempPassword };
  });
}

/**
 * The signed-in user changes their own password (needed while must_change_password is set).
 * Clears the flag and bumps session_version (old sessions end); the caller signs in again with the new one.
 */
export async function changeOwnPassword(userId: number, current: string, next: string) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user || !user.isActive) throw new UserError('Please sign in again.');
  if (!(await verifyPassword(String(current ?? ''), user.passwordHash))) throw new UserError('The current password is wrong.');
  const pw = String(next ?? '');
  // Same rule as everywhere else (management 27-11-2026: users choose freely), only not the temporary one.
  if (pw.length < MIN_PASSWORD_LENGTH) throw new UserError('Type the new password.');
  if (pw === current) throw new UserError('Choose a password different from the temporary one.');
  await prisma.$transaction([
    prisma.user.update({
      where: { id: user.id },
      data: { passwordHash: await hashPassword(pw), mustChangePassword: false, sessionVersion: { increment: 1 } },
    }),
    prisma.editLog.create({
      data: {
        tableName: 'users',
        recordId: user.id,
        fieldName: 'password',
        oldValue: user.mustChangePassword ? 'temporary' : 'set',
        newValue: 'changed by the user',
        userId: user.id,
        userName: `${user.name} (${user.username})`,
      },
    }),
  ]);
  // Sign-in id for the fresh sign-in (credentials provider takes an email or an old username).
  return { loginId: user.email ?? user.username };
}
