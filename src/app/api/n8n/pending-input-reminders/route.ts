import { isN8nRequest } from '@/lib/n8n';
import { sendPendingInputReminders } from '@/modules/controls/server/pendingInputs';

export const dynamic = 'force-dynamic';

/**
 * n8n daily: reminders for pending-input lines with an owner, past due (or no due date), not reminded for
 * approval_settings.pending_input_reminder_days. WhatsApp only when pending_input_whatsapp_on (default OFF).
 */
export async function POST(req: Request) {
  if (!isN8nRequest(req)) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    return Response.json(await sendPendingInputReminders());
  } catch (e) {
    console.error('[n8n pending-input-reminders]', e);
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
