import { isN8nRequest } from '@/lib/n8n';
import { calibrationDueAlerts } from '@/modules/factory/server/lab';

export const dynamic = 'force-dynamic';

/**
 * n8n daily cron: instrument calibration due-date trigger (Lab & Instruments, F-09). Instruments whose alert
 * date (due − lead days, Factory Settings / per instrument) has come are alerted once per due date.
 * POST -> { due, alerted, sent, wouldSend, message }   header x-api-key: N8N_API_KEY
 */
export async function POST(req: Request) {
  if (!isN8nRequest(req)) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    return Response.json(await calibrationDueAlerts());
  } catch (e) {
    console.error('[n8n calibration-due]', e);
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
