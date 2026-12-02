import { isN8nRequest } from '@/lib/n8n';
import { runLeakageChecks } from '@/modules/controls/server/leakage';

export const dynamic = 'force-dynamic';

/** n8n daily: run the automatic leakage checks (zinc vs norm, galvanising out / in, PO rate vs last). */
export async function POST(req: Request) {
  if (!isN8nRequest(req)) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    return Response.json({ checks: await runLeakageChecks('n8n (automatic)') });
  } catch (e) {
    console.error('[n8n leakage-checks]', e);
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
