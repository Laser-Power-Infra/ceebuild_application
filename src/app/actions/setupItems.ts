'use server';

import { read, write, toId } from '@/lib/actionResult';
import { ADMIN_ROLES } from '@/lib/auth/server';
import { assertCan } from '@/lib/useCanEdit';
import { listSetupItems, updateSetupItem } from '@/modules/setupItems/server';

// Pending setup (M-list): view logs.view (office + Admin), edit Admin.
export async function listSetupItemsAction() {
  return read(async () => {
    await assertCan('logs.view');
    return listSetupItems();
  });
}
export async function updateSetupItemAction(id: unknown, input: unknown) {
  return write((user) => updateSetupItem(toId(id, 'setup item'), (input ?? {}) as Record<string, unknown>, user), { roles: ADMIN_ROLES });
}
