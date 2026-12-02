import { isN8nRequest } from '@/lib/n8n';
import { UserError } from '@/lib/actionResult';
import { applyInspectionReply } from '@/modules/inspection/server/reply';

export const dynamic = 'force-dynamic';

/**
 * n8n: reply on an inspection call mail thread (client / TPIA). Header x-api-key: N8N_API_KEY.
 * Body: { callNo: "CCPL/0034/2026-27" | orderId + lot, scheduledDate?: "05-12-2026", inspector?: "...",
 *         micc?: { no, date, file?: { name, base64 | url, contentType? } }, threadId?: "<gmail thread id>" }
 * Same rules as the Schedule / Record MICC buttons (src/modules/inspection/server/calls.ts). Logged in
 * inspection_reply_log; a repeated post -> { status: "DUPLICATE" } and nothing changes.
 * Reply: { status: APPLIED | UNCHANGED | HELD | DUPLICATE, callId, callNo, callStatus, done[], notes[] } or { error }.
 */
export async function POST(req: Request) {
  if (!isN8nRequest(req)) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new UserError('Send one JSON object.');
    return Response.json(await applyInspectionReply(body as Record<string, unknown>));
  } catch (e) {
    if (e instanceof UserError) return Response.json({ error: e.message }, { status: 400 });
    console.error('[n8n inspection-reply]', e);
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
