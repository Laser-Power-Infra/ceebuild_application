import { isN8nRequest } from '@/lib/n8n';
import { runLcBgJobs } from '@/modules/accounts/server/lcbg';

export const dynamic = 'force-dynamic';

/**
 * Scheduler job for ACC-02 LC / BG (daily or hourly): reads Puja's queue decisions, moves accepted LC bills to
 * "Due", escalates bank submissions with no response after BANK_RESPONSE_ESCALATE_WD working days (once),
 * BG alerts 60 / 30 / 15 days before expiry (once each) and BG release dates reached. The app sends nothing:
 * n8n sends the returned lines (LCBG_MAIL_AUTO_SEND stays OFF).
 * POST { dryRun?: true, today?: "yyyy-mm-dd" }   header x-api-key: N8N_API_KEY
 */
export async function POST(req: Request) {
  if (!isN8nRequest(req)) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const body = (await req.json().catch(() => ({}))) as { dryRun?: boolean; today?: string };
    return Response.json(await runLcBgJobs({ dryRun: body.dryRun === true, today: body.today && /^\d{4}-\d{2}-\d{2}$/.test(body.today) ? body.today : undefined }));
  } catch (e) {
    console.error('[n8n lcbg-jobs]', e);
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
