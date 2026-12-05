import { isN8nRequest } from '@/lib/n8n';
import { AI_PAUSED_MESSAGE, aiPausedNow } from '@/lib/ai/guard';
import { checkEnquiryThreads } from '@/modules/enquiry/server/intake';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * n8n "Ceebuild – Read enquiry mails (Puja's mailbox)" (user 05-12-2026). n8n lists the new threads of
 * puja.agarwal@laserpowerinfra.com with its own Gmail credential and asks which to read:
 *   POST { mailbox: "puja", threads: [{ threadId, messageId, subject, date }] }   header x-api-key: N8N_API_KEY
 * -> { toRead: [threadId], skipped: [{ threadId, reason }], prompt, schema, model }
 * Threads already read, or the same enquiry already recorded from the Ceebuild mailbox, are skipped (one enquiry per
 * unique thread). n8n then reads each toRead thread with Gemini and posts it to /api/n8n/enquiry-intake with
 * { mailbox: "puja", messageId, ... }.
 */
export async function POST(req: Request) {
  if (!isN8nRequest(req)) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  if (await aiPausedNow()) return Response.json({ aiPaused: true, message: AI_PAUSED_MESSAGE, toRead: [], skipped: [] });
  let body: { mailbox?: string; threads?: { threadId?: string; messageId?: string | null; subject?: string | null; date?: string | null }[] };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: 'Body must be JSON.' }, { status: 400 });
  }
  try {
    return Response.json(await checkEnquiryThreads(body.mailbox ?? 'puja', (body.threads ?? []).slice(0, 100)));
  } catch (e) {
    console.error('[n8n enquiry-threads-check]', e);
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
