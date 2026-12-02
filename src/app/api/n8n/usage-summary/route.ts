import { isN8nRequest } from '@/lib/n8n';
import { usageSummary } from '@/modules/admin/server/usage';

export const dynamic = 'force-dynamic';

/**
 * Users usage summary for Puja (spec 7D "daily / weekly summary to Puja"). n8n schedules it and sends
 * the text itself; the app only answers (no mail / WhatsApp from here).
 * POST ?period=daily|weekly[&date=yyyy-mm-dd (last day, default yesterday IST)]
 *   -> { period, from, to, subject, text, rows, flagged }
 * header x-api-key: N8N_API_KEY
 */
export async function POST(req: Request) {
  if (!isN8nRequest(req)) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const u = new URL(req.url);
    const period = u.searchParams.get('period') === 'weekly' ? 'weekly' : 'daily';
    return Response.json(await usageSummary(period, u.searchParams.get('date') ?? undefined));
  } catch (e) {
    console.error('[n8n usage-summary]', e);
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
