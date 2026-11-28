'use server';

import { write, UserError, type ActionResult } from '@/lib/actionResult';
import { getSessionUser } from '@/lib/auth/server';
import { rolesWith } from '@/lib/auth/permissions';
import { changeOwnPassword, createUserWithTempPassword } from '@/lib/auth/users';

/** Admin: new login with a temporary password (shown once); the user must change it at first sign-in. */
export async function createUserWithTempPasswordAction(name: unknown, email: unknown, role: unknown) {
  return write((user) => createUserWithTempPassword(String(name ?? ''), String(email ?? ''), String(role ?? ''), user), {
    roles: rolesWith('users.manage'),
    fallback: 'Could not create the user',
  });
}

/**
 * Own password change. Not wrapped in write(): requireUser() refuses users who still have to change
 * their temporary password, and this is the one action they need.
 */
export async function changeOwnPasswordAction(current: unknown, next: unknown): Promise<ActionResult<{ loginId: string }>> {
  try {
    const user = await getSessionUser();
    if (!user) return { success: false, error: 'Please sign in again.' };
    return { success: true, data: await changeOwnPassword(user.id, String(current ?? ''), String(next ?? '')) };
  } catch (err) {
    if (err instanceof UserError) return { success: false, error: err.message };
    console.error('change password failed', err);
    return { success: false, error: 'Could not change the password' };
  }
}
