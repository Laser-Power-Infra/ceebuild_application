'use server';

import { read, write } from '@/lib/actionResult';
import { rolesWith } from '@/lib/auth/permissions';
import { assertCan } from '@/lib/useCanEdit';
import { confirmPos, poGroupLines, poGroups, undoPoConfirm } from '@/modules/legacy/server/poConfirm';

// Legacy dispatch "PO to be updated" (Puja 01-12-2026, item 25): view logs.view, confirm orders.edit.

export async function legacyPoGroupsAction(filter: unknown) {
  return read(async () => {
    await assertCan('logs.view');
    const f = filter && typeof filter === 'object' ? (filter as Record<string, unknown>) : {};
    return poGroups({ show: String(f.show ?? ''), q: String(f.q ?? '') });
  });
}
export async function legacyPoLinesAction(ids: unknown) {
  return read(async () => {
    await assertCan('logs.view');
    return poGroupLines(Array.isArray(ids) ? ids.map(String) : []);
  });
}
export async function confirmLegacyPosAction(items: unknown) {
  return write((user) => confirmPos(items, user), { roles: rolesWith('orders.edit') });
}
export async function undoLegacyPosAction(ids: unknown) {
  return write((user) => undoPoConfirm(ids, user), { roles: rolesWith('orders.edit') });
}
