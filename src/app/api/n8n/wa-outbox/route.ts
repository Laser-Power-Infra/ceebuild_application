import { isN8nRequest } from '@/lib/n8n';
import { flushOutbox } from '@/modules/stores/server/common';

export const dynamic = 'force-dynamic';

/**
 * n8n (schedule) -> send QUEUED WhatsApp outbox messages (RM receipt notes) through the existing WhatsApp helper.
 * Only QUEUED rows are sent: while stores_settings.receipt_note_auto_send is OFF every note is HELD and never sent.
 * POST {}  headers: x-api-key (N8N_API_KEY), x-evolution-key (when EVOLUTION_API_KEY is not set on the server).
 */
export async function POST(req: Request) {
  if (!isN8nRequest(req)) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const r = await flushOutbox(20, req.headers.get('x-evolution-key'));
    return Response.json({ sent: r.filter((x) => x.ok).length, results: r });
  } catch (e) {
    console.error('[n8n wa-outbox]', e);
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
