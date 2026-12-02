import { isN8nRequest } from '@/lib/n8n';
import { runEscalations } from '@/modules/controls/server/approvalQueue';

export const dynamic = 'force-dynamic';

/**
 * n8n hourly: approvals pending longer than the matrix escalation hours (or any while "Puja away") are
 * escalated once to the backup / delegate with a one-tap link. WhatsApp only when
 * approval_settings.escalation_whatsapp_on (default OFF -> "WOULD_SEND" + the link in the response).
 * POST { dryRun?: true } -> { checked, escalated, items }   header x-api-key: N8N_API_KEY
 */
export async function POST(req: Request) {
  if (!isN8nRequest(req)) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const body = (await req.json().catch(() => ({}))) as { dryRun?: boolean };
    return Response.json(await runEscalations({ dryRun: body.dryRun === true }));
  } catch (e) {
    console.error('[n8n approval-escalations]', e);
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
