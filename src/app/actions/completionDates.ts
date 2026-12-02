'use server';

import { read, write, toId } from '@/lib/actionResult';
import { rolesWith } from '@/lib/auth/permissions';
import { ADMIN_ROLES } from '@/lib/auth/server';
import * as ch from '@/modules/cockpit/server/completionHistory';

// Expected completion date history, revised date told to the client, completion / readiness settings
// (GAPS_m14 WP1 / WP5, 02-12-2026 r3).
const obj = (v: unknown) => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});

export async function orderCompletionAction(orderId: unknown) {
  return read(() => ch.orderCompletionView(toId(orderId, 'order')));
}
export async function recordRevisedDateAction(orderId: unknown, input: unknown) {
  return write((u) => ch.recordRevisedDate(toId(orderId, 'order'), obj(input), u), { roles: rolesWith('orders.edit') });
}
export async function deleteRevisedDateAction(id: unknown, reason: unknown) {
  return write((u) => ch.deleteRevisedDate(toId(id, 'entry'), reason, u), { roles: rolesWith('orders.edit') });
}
export async function saveCompletionSettingsAction(input: unknown) {
  return write((u) => ch.saveCompletionSettings(obj(input), u), { roles: ADMIN_ROLES });
}
