import { isN8nRequest } from '@/lib/n8n';
import { UserError } from '@/lib/actionResult';
import { markTrackingSent, trackingDaily } from '@/modules/orderExec/server/logistics';

export const dynamic = 'force-dynamic';

/**
 * n8n → app: dispatch tracking mails to the consignee (spec 7C). Header x-api-key: N8N_API_KEY.
 *   { action: "daily" }            – once a day: drafts one update per in-transit dispatch and returns the
 *                                    QUEUED mails { drafted, queued: [{ id, to, subject, body }] }.
 *                                    Mails are QUEUED only when Execution settings TRACKING_MAIL_AUTO_SEND = true
 *                                    (default false = drafts only, nothing to send).
 *   { action: "sent", ids: [1,2] } – n8n confirms the mails it sent.
 */
export async function POST(req: Request) {
  if (!isN8nRequest(req)) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const body = (await req.json().catch(() => null)) as { action?: string; ids?: unknown[] } | null;
    if (!body || typeof body !== 'object') throw new UserError('Send one JSON object.');
    if (body.action === 'daily') return Response.json(await trackingDaily());
    if (body.action === 'sent') {
      const ids = (Array.isArray(body.ids) ? body.ids : []).map(Number).filter((n) => Number.isInteger(n) && n > 0);
      if (!ids.length) throw new UserError('ids missing.');
      return Response.json(await markTrackingSent(ids));
    }
    throw new UserError('action must be "daily" or "sent".');
  } catch (e) {
    if (e instanceof UserError) return Response.json({ error: e.message }, { status: 400 });
    console.error('[n8n dispatch-tracking]', e);
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
