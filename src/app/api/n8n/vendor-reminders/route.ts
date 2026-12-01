import { isN8nRequest } from '@/lib/n8n';
import { runVendorReminders } from '@/modules/vendor/server/notices';

export const dynamic = 'force-dynamic';

/**
 * n8n hourly schedule (Puja 01-12-2026): vendor discrepancy notices not acknowledged within the
 * reminder window (vendor_notify_settings.reminder_hours, 24) get a reminder e-mail + WhatsApp and
 * the first reminder is flagged to the GM; queued WhatsApp messages go out once WhatsApp Business is
 * configured. Nothing leaves the server unless VENDOR_NOTIFY=on and the settings switch is on.
 * POST -> { open, reminders, flushedWhatsApp, results }   header x-api-key: N8N_API_KEY
 */
export async function POST(req: Request) {
  if (!isN8nRequest(req)) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    return Response.json(await runVendorReminders());
  } catch (e) {
    console.error('[n8n vendor-reminders]', e);
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
