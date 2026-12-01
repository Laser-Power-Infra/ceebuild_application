import { after } from 'next/server';
import { isN8nRequest } from '@/lib/n8n';
import { UserError } from '@/lib/actionResult';
import { finishWithAlert, runPowerBi, safeExecute, startRun, type RunKind } from '@/modules/powerbi/server/run';

export const dynamic = 'force-dynamic';
export const maxDuration = 3600;

/**
 * n8n daily cron 19:00 IST (13:30 UTC): S11 Power BI extract (docs/S11_POWERBI.md).
 * POST ?mode=extract|discover [&async=1]   header x-api-key: N8N_API_KEY
 *  - default: waits for the run and returns it ({ ok, runId, status, tables, errors, alert }).
 *  - async=1: returns 202 { runId } at once; the run continues on the server (result in the run log /
 *    GET /api/n8n/powerbi-extract/snapshot).
 * On FAILED / PARTIAL the app mails Puja (n8n workflow "ceebuild-send-mail"); the failure is also in the
 * response (ok=false, alert.sent) so the n8n workflow can alert itself when the mail could not be sent.
 * NOT_CONFIGURED (no Power BI credentials yet) is logged, not mailed.
 */
export async function POST(req: Request) {
  if (!isN8nRequest(req)) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  const url = new URL(req.url);
  const kind: RunKind = url.searchParams.get('mode')?.toLowerCase() === 'discover' ? 'DISCOVER' : 'EXTRACT';
  try {
    if (url.searchParams.get('async') === '1') {
      const id = await startRun(kind, 'n8n');
      after(async () => {
        await finishWithAlert(await safeExecute(id, kind));
      });
      return Response.json({ ok: true, runId: id, status: 'RUNNING' }, { status: 202 });
    }
    const r = await runPowerBi(kind, 'n8n');
    return Response.json({ ok: r.status === 'OK', ...r, report: undefined });
  } catch (e) {
    if (e instanceof UserError) return Response.json({ ok: false, error: e.message }, { status: 409 });
    console.error('[n8n powerbi-extract]', e);
    return Response.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}
