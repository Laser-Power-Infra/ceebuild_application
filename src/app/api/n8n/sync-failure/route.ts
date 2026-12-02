import { isN8nRequest } from '@/lib/n8n';
import { UserError } from '@/lib/actionResult';
import { recordSyncAlert } from '@/modules/controls/server/audit';

export const dynamic = 'force-dynamic';

/**
 * n8n reports an app / Tally / n8n sync failure (or recovery). Logged in sync_alerts (Masters & Admin ›
 * Audit trail › Sync alerts); WhatsApp to approval_settings.sync_alert_phones only when
 * sync_alert_whatsapp_on (default OFF). POST { system: "TALLY", status?: "FAILED" | "RECOVERED", message?, detail? }
 */
export async function POST(req: Request) {
  if (!isN8nRequest(req)) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    return Response.json(await recordSyncAlert(body));
  } catch (e) {
    if (e instanceof UserError) return Response.json({ error: e.message }, { status: 400 });
    console.error('[n8n sync-failure]', e);
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
