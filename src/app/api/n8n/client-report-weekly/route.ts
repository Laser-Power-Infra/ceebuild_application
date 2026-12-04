import { isN8nRequest } from '@/lib/n8n';
import { weeklyClientReports } from '@/modules/orders/server/clientReport';

export const dynamic = 'force-dynamic';

/**
 * n8n weekly cron (Monday 10:00): client execution reports. Mails only when CLIENT_REPORT_SEND=on; the first mail per
 * order is held for Puja's approval. POST -> { held, wouldSend, sent, noContact, failed }   header x-api-key: N8N_API_KEY
 */
export async function POST(req: Request) {
  if (!isN8nRequest(req)) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const base = process.env.APP_BASE_URL ?? process.env.NEXTAUTH_URL ?? new URL(req.url).origin;
    return Response.json(await weeklyClientReports(base));
  } catch (e) {
    console.error('[n8n client-report-weekly]', e);
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
