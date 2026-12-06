import { isN8nRequest } from '@/lib/n8n';
import { accountsDailyMail } from '@/modules/accounts/server/dailyMail';

export const dynamic = 'force-dynamic';

/**
 * Accounts daily mailer (Puja 06-12-2026): ONE combined accounts mail a day – material received at the factory but
 * not booked in Tally (repeated daily until booked), app entries not in Tally, billing differences, collection
 * reminders, LC / BG actions, cash alert. n8n schedules it once a day and sends `html` to `to` / `cc` only when
 * `send` is true (acc_settings ACCOUNTS_DAILY_AUTO_SEND = 1; default off = `wouldSend`, nothing mailed).
 * GET or POST -> { date, to, cc, subject, html, text, count, sections, send, wouldSend, note, warnings }
 * header x-api-key: N8N_API_KEY. Read only.
 */
async function handle(req: Request) {
  if (!isN8nRequest(req)) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    return Response.json(await accountsDailyMail(process.env.NEXTAUTH_URL ?? ''));
  } catch (e) {
    console.error('[n8n accounts-daily]', e);
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}

export const GET = handle;
export const POST = handle;
