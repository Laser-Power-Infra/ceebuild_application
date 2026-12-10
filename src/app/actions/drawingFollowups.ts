'use server';

import { read, write, toId } from '@/lib/actionResult';
import { assertCan } from '@/lib/useCanEdit';

// Drawing follow-ups to clients (Puja 10-12-2026): list for Office / Admin; Send / Hold / Resume / Close / recipients
// Admin only (the server checks). The app never mails: Send queues the row for n8n.

const m = () => import('@/modules/drawingmap/server/drawingFollowups');

export async function listDrawingFollowupsAction(all?: unknown) {
  return read(async () => {
    await assertCan('orders.view');
    return (await m()).listFollowups({ all: all === true });
  });
}
export async function sendDrawingFollowupAction(id: unknown) {
  return write(async (u) => (await m()).sendFollowup(toId(id, 'follow-up'), u), { roles: ['Admin'], fallback: 'Could not queue the follow-up' });
}
export async function holdDrawingFollowupAction(id: unknown, reason: unknown) {
  return write(async (u) => (await m()).holdFollowup(toId(id, 'follow-up'), reason, u), { roles: ['Admin'], fallback: 'Could not hold the follow-up' });
}
export async function resumeDrawingFollowupAction(id: unknown) {
  return write(async (u) => (await m()).resumeFollowup(toId(id, 'follow-up'), u), { roles: ['Admin'], fallback: 'Could not resume the follow-up' });
}
export async function closeDrawingFollowupAction(id: unknown, reason: unknown) {
  return write(async (u) => (await m()).closeFollowup(toId(id, 'follow-up'), reason, u), { roles: ['Admin'], fallback: 'Could not close the follow-up' });
}
export async function setDrawingFollowupRecipientsAction(id: unknown, to: unknown, cc: unknown) {
  return write(async (u) => (await m()).setFollowupRecipients(toId(id, 'follow-up'), { to, cc }, u), { roles: ['Admin'], fallback: 'Could not save the recipients' });
}
/** Build / refresh the rows now (Admin) – same as the daily job. */
export async function refreshDrawingFollowupsAction() {
  return write(async (u) => (await m()).runDrawingFollowups(u.name), { roles: ['Admin'], fallback: 'Could not refresh the follow-ups' });
}
