import { isN8nRequest } from '@/lib/n8n';
import { runInspectionTriggers } from '@/modules/satya/server/triggers';

export const dynamic = 'force-dynamic';

/**
 * n8n schedule (spec 7A): inspection trigger – one notice per vehicle load ready and not offered,
 * logged in the order's execution plan. Idempotent. While INSPECTION_NOTICE_AUTO_SEND is OFF nothing is sent.
 * POST -> { checked, created, released, held }   header x-api-key: N8N_API_KEY
 */
export async function POST(req: Request) {
  if (!isN8nRequest(req)) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    return Response.json(await runInspectionTriggers('n8n'));
  } catch (e) {
    console.error('[n8n production-triggers]', e);
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
