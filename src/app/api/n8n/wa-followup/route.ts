import { isN8nRequest } from '@/lib/n8n';
import { createFollowup } from '@/modules/waFollowup/server/service';

export const dynamic = 'force-dynamic';

/**
 * Raise ONE numbered follow-up from outside the app (a task that stays with Claude / n8n, e.g. "Power BI export failed two runs
 * in a row"). Body { typeKey, subject, body?, refKey?, originTask? }. One call = one record = one number; a record still waiting
 * for the same typeKey + refKey is returned instead (created: false). It is sent by the wa-followup job (auto-send ON) or
 * "Send now" in the tab – this route never sends.
 */
export async function POST(req: Request) {
  if (!isN8nRequest(req)) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const typeKey = String(b.typeKey ?? '').trim();
  const subject = String(b.subject ?? '').trim();
  if (!typeKey || !subject) return Response.json({ error: 'typeKey and subject are required' }, { status: 400 });
  try {
    const r = await createFollowup({ typeKey, subject, body: String(b.body ?? ''), refKey: String(b.refKey ?? '').trim() || null, originTask: String(b.originTask ?? '').trim() || 'n8n', by: 'n8n (automatic)' });
    return Response.json({ ok: true, id: r.id, no: r.no, created: r.created });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
}
