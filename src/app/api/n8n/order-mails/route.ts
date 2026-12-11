import { isN8nRequest } from '@/lib/n8n';
import { AI_PAUSED_MESSAGE, aiPausedNow } from '@/lib/ai/guard';
import { numSetting } from '@/lib/orderExec/settings';
import { ordersPerRun } from '@/lib/orders/mailSync';
import { execSettings } from '@/modules/orderExec/server/common';
import { orderMailsForN8n } from '@/modules/orders/server/mailCheck';
import { recordMailJobRun } from '@/modules/orderMails/server/sync';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/** Most orders one run may read (each order = a few mail-archive calls + one Gemini reading in n8n). */
const RUN_CAP = 25;

/**
 * n8n "Ceebuild – Order mail check": open orders whose mails were not read in the last 6 hours, with
 * their mail threads, the files not yet on the order (Drive ids) and the Gemini request.
 * GET /api/n8n/order-mails?limit=3[&orderIds=1,2]   header x-api-key: N8N_API_KEY
 * Rule 230 (Puja 11-12-2026): a scheduled run reads exec_settings ORDER_MAILS_PER_RUN orders (default 10) when the n8n
 * node asks for fewer (it passes limit=3), at most 25 – raised from Admin › Settings without editing n8n. Every call is
 * recorded as the run time of job "order-mails" ("Mail job not run for N h" on the orders).
 */
export async function GET(req: Request) {
  if (!isN8nRequest(req)) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  const url = new URL(req.url);
  const ids = (url.searchParams.get('orderIds') ?? '').split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0);
  const asked = Number(url.searchParams.get('limit')) || null;
  // "Check mails now" (orderIds) reads exactly the picked orders; a scheduled run takes the setting when n8n asks for fewer.
  const limit = ids.length ? Math.min(Math.max(asked ?? ids.length, ids.length, 1), RUN_CAP) : ordersPerRun(asked, numSetting(await execSettings(), 'ORDER_MAILS_PER_RUN'), RUN_CAP);
  // AI spend guard: while AI is paused (budget) n8n gets no orders to send to Gemini.
  if (await aiPausedNow()) {
    await recordMailJobRun('order-mails', 'AI paused – no orders handed out');
    return Response.json({ aiPaused: true, message: AI_PAUSED_MESSAGE, orders: [] });
  }
  try {
    const out = await orderMailsForN8n(limit, ids.length ? ids : undefined);
    await recordMailJobRun('order-mails', `${out.orders.length} order(s) handed out (limit ${limit}${asked ? `, n8n asked ${asked}` : ''})`);
    return Response.json(out);
  } catch (e) {
    console.error('[n8n order-mails]', e);
    await recordMailJobRun('order-mails', (e as Error).message, 'ERROR');
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
