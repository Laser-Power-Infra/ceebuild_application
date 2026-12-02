import { isN8nRequest } from '@/lib/n8n';
import { leakageSummaryFor } from '@/modules/controls/server/leakage';

export const dynamic = 'force-dynamic';

/** Leakage summary for the MIS: POST { month?: "yyyy-mm" } (default last month). */
export async function POST(req: Request) {
  if (!isN8nRequest(req)) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const body = (await req.json().catch(() => ({}))) as { month?: string };
    const d = new Date(Date.now() + 5.5 * 3600000);
    d.setUTCDate(1);
    d.setUTCMonth(d.getUTCMonth() - 1);
    const month = /^\d{4}-\d{2}$/.test(body.month ?? '') ? body.month! : d.toISOString().slice(0, 7);
    return Response.json(await leakageSummaryFor(month));
  } catch (e) {
    console.error('[n8n leakage-summary]', e);
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
