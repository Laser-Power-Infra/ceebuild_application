import { isN8nRequest } from '@/lib/n8n';
import { cockpitDigest } from '@/modules/cockpit/server/digest';

export const dynamic = 'force-dynamic';

/**
 * Daily 9 am digest of the Home cockpit (Puja 01-12-2026, msgs 10/12): "Actions to be taken" and the
 * red "Deliveries at risk", as mail HTML and a WhatsApp text. n8n schedules it and sends both.
 * GET or POST -> { date, counts, subject, html, whatsapp, actions, deliveriesRed, warnings }
 * header x-api-key: N8N_API_KEY
 */
async function handle(req: Request) {
  if (!isN8nRequest(req)) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    return Response.json(await cockpitDigest(process.env.NEXTAUTH_URL ?? ''));
  } catch (e) {
    console.error('[n8n cockpit-digest]', e);
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}

export const GET = handle;
export const POST = handle;
