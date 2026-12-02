import { isN8nRequest } from '@/lib/n8n';
import { cashAlert } from '@/modules/accounts/server/cashflow';

export const dynamic = 'force-dynamic';

/**
 * 13-week cash flow alert (agreed 01-12-2026) for the n8n WhatsApp workflow (x-api-key = N8N_API_KEY).
 * GET -> { asOf, minCash, minCashPending, alertWeeks, redWeeks: [{ week, start, closing, gap }], alert, send, wouldSend, message }.
 * n8n sends the WhatsApp message only when `send` is true (Accounts setting CASH_ALERT_AUTO_SEND = 1, default OFF:
 * then `wouldSend` is reported and nothing should be sent). Read-only: nothing is written.
 */
export async function GET(req: Request) {
  if (!isN8nRequest(req)) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    return Response.json(await cashAlert());
  } catch (e) {
    console.error('[n8n cash-alert]', e);
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
