'use server';
import { read, write, toId } from '@/lib/actionResult';
import { ADMIN_ROLES } from '@/lib/auth/server';
import { assertCan } from '@/lib/useCanEdit';
import { accessDetail, listAccessUsers, saveAccess } from '@/modules/admin/server/pageAccess';

/** Page access (Puja 24-12-2026, /dev/access): Admin only. */
export async function pageAccessUsersAction() {
  return read(async () => {
    await assertCan('users.manage');
    return listAccessUsers();
  });
}
export async function pageAccessDetailAction(id: unknown) {
  return read(async () => {
    await assertCan('users.manage');
    return accessDetail(toId(id, 'user'));
  });
}
export async function savePageAccessAction(id: unknown, role: unknown, pages: unknown) {
  return write((u) => saveAccess({ id: toId(id, 'user'), role, pages: (pages && typeof pages === 'object' ? pages : {}) as Record<string, unknown> }, u), { roles: ADMIN_ROLES });
}
