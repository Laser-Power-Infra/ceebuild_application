import { isN8nRequest } from '@/lib/n8n';
import { growthDailyRun } from '@/modules/growth/server/daily';

export const dynamic = 'force-dynamic';

/**
 * Growth daily run (in-app scheduler job "growth-daily"; this route stays for n8n / manual runs):
 * references / performance-certificate requests from closed orders, quote follow-ups due (day 3 / 7 / 15),
 * dormant clients, vendor registrations to renew. Returns the digest text for n8n to mail / WhatsApp –
 * nothing is sent from the app.
 * POST [?dryRun=1]   header x-api-key: N8N_API_KEY
 */
export async function POST(req: Request) {
  if (!isN8nRequest(req)) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    return Response.json(await growthDailyRun({ dryRun: new URL(req.url).searchParams.get('dryRun') === '1' }));
  } catch (e) {
    console.error('[n8n growth-daily]', e);
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
