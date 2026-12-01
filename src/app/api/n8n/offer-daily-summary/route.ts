import { isN8nRequest } from '@/lib/n8n';
import { sendOfferSummary } from '@/modules/offer/server/summary';

export const dynamic = 'force-dynamic';

/**
 * n8n daily schedule (Puja 01-12-2026): mail Puja the offers sent automatically today (while
 * OFFER_AUTO_SEND is OFF: the offers that would have been sent), plus held / failed ones.
 * POST [?date=yyyy-mm-dd][&dryRun=1] -> { date, globalOn, rows, counts, subject, body, mail }
 * header x-api-key: N8N_API_KEY
 */
export async function POST(req: Request) {
  if (!isN8nRequest(req)) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const u = new URL(req.url);
    return Response.json(await sendOfferSummary({ date: u.searchParams.get('date') ?? undefined, dryRun: u.searchParams.get('dryRun') === '1' }));
  } catch (e) {
    console.error('[n8n offer-daily-summary]', e);
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
