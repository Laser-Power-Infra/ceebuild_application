import { isN8nRequest } from '@/lib/n8n';
import { runHourlyCheck } from '@/modules/factory/server/hourly';

export const dynamic = 'force-dynamic';

/**
 * n8n hourly cron (factory floor, spec 7B): machine-wise hourly check for the latest due shift slot.
 * POST { slot?: number, dryRun?: boolean }   header x-api-key: N8N_API_KEY
 * -> { checked, date, hourSlot, running, idle, missing, noProduction, message, escalationMessage, alerts }
 * The WhatsApp text says "No ongoing production" + reasons when nothing runs; machines idle / not entered for
 * Factory Settings "escalate after" slots in a row go to the escalation recipients. Logged once per slot and
 * level (idempotent). Sent only when Factory Settings hourly auto-send is ON (default OFF = "would send");
 * n8n may also forward `message` itself through /api/n8n/whatsapp.
 */
export async function POST(req: Request) {
  if (!isN8nRequest(req)) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const b = (await req.json().catch(() => ({}))) as { slot?: unknown; dryRun?: unknown };
    const slot = b.slot === undefined || b.slot === null || b.slot === '' ? null : Number(b.slot);
    if (slot !== null && (!Number.isInteger(slot) || slot < 0 || slot > 23)) return Response.json({ error: 'slot must be an hour 0-23' }, { status: 400 });
    return Response.json(await runHourlyCheck({ slot, dryRun: b.dryRun === true }));
  } catch (e) {
    console.error('[n8n hourly-check]', e);
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
