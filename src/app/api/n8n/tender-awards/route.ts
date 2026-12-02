import { isN8nRequest } from '@/lib/n8n';
import { ingestTenderAwards } from '@/modules/growth/server/intel';
import type { TenderAwardIn } from '@/lib/growth/social';

export const dynamic = 'force-dynamic';

/**
 * AI tender scan (Puja 01-12-2026, 7D): n8n scans utility tenders / awards and posts the winners.
 * Structure-heavy awards make the winning EPC a Growth prospect (source TENDER). Idempotent per
 * source + tender no. + winner. The workflow itself is not activated from here.
 * POST { awards: [{ source, tenderNo, utility, state, title, awardedTo, value, awardDate, url, summary }] }
 * header x-api-key: N8N_API_KEY
 */
export async function POST(req: Request) {
  if (!isN8nRequest(req)) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const body = (await req.json().catch(() => null)) as { awards?: unknown } | unknown[] | null;
    const items = Array.isArray(body) ? body : Array.isArray((body as { awards?: unknown })?.awards) ? ((body as { awards: unknown[] }).awards) : null;
    if (!items) return Response.json({ error: 'Send { awards: [...] }' }, { status: 400 });
    if (items.length > 500) return Response.json({ error: 'At most 500 awards per call' }, { status: 400 });
    return Response.json(await ingestTenderAwards(items.filter((x) => x && typeof x === 'object') as TenderAwardIn[]));
  } catch (e) {
    console.error('[n8n tender-awards]', e);
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
