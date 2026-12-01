import { isN8nRequest } from '@/lib/n8n';
import { UserError } from '@/lib/actionResult';
import { fromMailReader } from '@/modules/approvals/server/register';

export const dynamic = 'force-dynamic';

/**
 * n8n mail reader (Puja 01-12-2026, message 8): a QAP / drawing / AD sent to the client outside the
 * app, or the client's reply, picked up from the order thread -> approval register.
 * POST { poNumber | orderId, docType: QAP|DRAWING|AD|OTHER, docNo, rev, title?, dateSent, sentTo?,
 *        sentCc?, mailThreadLink?, fileLink?, status?, approvalRef?, approvalDate?, clientComments? }
 * header x-api-key: N8N_API_KEY -> { id, orderId, status }
 */
export async function POST(req: Request) {
  if (!isN8nRequest(req)) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    return Response.json(await fromMailReader(body));
  } catch (e) {
    if (e instanceof UserError) return Response.json({ error: e.message }, { status: 400 });
    console.error('[n8n approval-register]', e);
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
