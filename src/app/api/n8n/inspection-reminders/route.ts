import { isN8nRequest } from '@/lib/n8n';
import { sendInspectionReminders } from '@/modules/inspection/server/calls';

export const dynamic = 'force-dynamic';

/**
 * n8n daily cron: inspection calls SENT with no date confirmed get a reminder at 3 and 7 days
 * (same To / cc, letter attached). POST -> { checked, sent, results }   header x-api-key: N8N_API_KEY
 */
export async function POST(req: Request) {
  if (!isN8nRequest(req)) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    return Response.json(await sendInspectionReminders());
  } catch (e) {
    console.error('[n8n inspection-reminders]', e);
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
