'use server';

import { read, write, toId } from '@/lib/actionResult';
import { assertCan } from '@/lib/useCanEdit';

// Client query follow-ups (Puja 21-12-2026): list for anyone with orders.view; changes for Admin / Office (the server
// logs each one); "Send now" Admin only.

const m = () => import('@/modules/orders/server/clientFollowups');

export async function listClientFollowupsAction(all?: unknown) {
  return read(async () => {
    await assertCan('orders.view');
    return (await m()).listClientFollowups({ all: all === true });
  });
}
export async function createClientFollowupAction(input: unknown) {
  return write(async (u) => (await m()).createClientFollowup((input ?? {}) as Record<string, unknown>, u), { roles: ['Admin', 'User', 'Execution'], fallback: 'Could not create the follow-up' });
}
export async function updateClientFollowupAction(id: unknown, input: unknown) {
  return write(async (u) => (await m()).updateClientFollowup(toId(id, 'follow-up'), (input ?? {}) as Record<string, unknown>, u), { roles: ['Admin', 'User', 'Execution'], fallback: 'Could not save' });
}
export async function answerClientFollowupItemAction(id: unknown, key: unknown, answer: unknown) {
  return write(async (u) => (await m()).answerClientFollowupItem(toId(id, 'follow-up'), String(key ?? ''), answer, u), { roles: ['Admin', 'User', 'Execution'], fallback: 'Could not mark the point' });
}
export async function setClientFollowupStatusAction(id: unknown, action: unknown, reason: unknown) {
  const a = action === 'hold' || action === 'close' || action === 'resume' ? action : 'resume';
  return write(async (u) => (await m()).setClientFollowupStatus(toId(id, 'follow-up'), a, reason, u), { roles: ['Admin', 'User', 'Execution'], fallback: 'Could not change the status' });
}
export async function sendClientFollowupNowAction(id: unknown) {
  return write(async (u) => (await m()).sendClientFollowupNow(toId(id, 'follow-up'), u), { roles: ['Admin'], fallback: 'Could not send' });
}
