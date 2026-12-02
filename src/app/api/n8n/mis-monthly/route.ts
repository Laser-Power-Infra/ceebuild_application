import { isN8nRequest } from '@/lib/n8n';
import { misMonthlyRun } from '@/modules/management/server/mis';

export const dynamic = 'force-dynamic';

/**
 * Monthly MIS (agreed 01-12-2026): n8n calls this on the 5th after the Tally sync. The previous month's
 * MIS is generated (unless locked) and locked once Puja's commentary is approved (or lock=1). Returns
 * the headline, PDF link (GET with the same x-api-key) and whether it may be sent; n8n mails admin users
 * and WhatsApps the headline – the app sends nothing itself.
 * POST [?month=yyyy-mm][&dryRun=1][&lock=1]   header x-api-key: N8N_API_KEY
 */
export async function POST(req: Request) {
  if (!isN8nRequest(req)) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const u = new URL(req.url);
    const base = process.env.APP_BASE_URL || process.env.NEXTAUTH_URL || u.origin;
    return Response.json(await misMonthlyRun({ month: u.searchParams.get('month') ?? undefined, baseUrl: base, dryRun: u.searchParams.get('dryRun') === '1', lock: u.searchParams.get('lock') === '1' }));
  } catch (e) {
    console.error('[n8n mis-monthly]', e);
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
