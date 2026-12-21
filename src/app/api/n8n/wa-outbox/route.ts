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
    // Puja 21-12-2026 ("app se bhejo, n8n band karo"): the outbox is sent ONLY by the app's own scheduler (job wa-outbox,
    // every 10 min). This hook no longer sends – it answers 0 so an old n8n schedule cannot double the messages.
    void flushOutbox;
    return Response.json({ sent: 0, results: [], note: 'disabled – the app scheduler sends the WhatsApp outbox' });
  } catch (e) {
    console.error('[n8n wa-outbox]', e);
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
