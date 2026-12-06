import { isN8nRequest } from '@/lib/n8n';
import { AI_PAUSED_MESSAGE, aiPausedNow } from '@/lib/ai/guard';
import { mailDbConfigured } from '@/lib/mailDb';
import { autoCreateOrders, n8nPoMails } from '@/modules/poIntake/server/intake';

export const dynamic = 'force-dynamic';

/**
 * n8n schedule ("Ceebuild – Read PO mails"): new customer-PO mails from the mail archive that have
 * not been read yet, with the Drive ids of their files and the Gemini prompt / schema / model.
 * GET /api/n8n/po-mails?days=21&limit=5   header x-api-key: N8N_API_KEY
 * Each call first turns the PO mails read earlier into orders where that is safe (autoCreateOrders).
 */
export async function GET(req: Request) {
  if (!isN8nRequest(req)) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  if (!mailDbConfigured()) return Response.json({ error: 'MAIL_API_URL is not set on the dashboard (email portal API).' }, { status: 503 });
  const url = new URL(req.url);
  const days = Math.min(Math.max(Number(url.searchParams.get('days')) || 21, 1), 120);
  const limit = Math.min(Math.max(Number(url.searchParams.get('limit')) || 5, 1), 20);
  let autoOrders: unknown = null;
  try {
    autoOrders = await autoCreateOrders(5);
  } catch (e) {
    console.error('[n8n po-mails] auto orders', e);
  }
  // PO lifecycle checks (rejected / draft / same PO again / same project): raised for Puja, never applied.
  try {
    const { scanStatusWatch } = await import('@/modules/orders/server/statusWatch');
    await scanStatusWatch();
  } catch (e) {
    console.error('[n8n po-mails] PO checks', e);
  }
  // AI spend guard: while AI is paused (budget) n8n gets no mails to send to Gemini.
  if (await aiPausedNow()) return Response.json({ aiPaused: true, message: AI_PAUSED_MESSAGE, mails: [], autoOrders });
  try {
    return Response.json({ ...(await n8nPoMails(days, limit)), autoOrders });
  } catch (e) {
    console.error('[n8n po-mails]', e);
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
