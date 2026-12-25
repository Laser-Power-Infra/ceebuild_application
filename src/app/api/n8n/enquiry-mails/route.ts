import { isN8nRequest } from '@/lib/n8n';
import { AI_PAUSED_MESSAGE, aiPausedNow } from '@/lib/ai/guard';
import { mailDbConfigured } from '@/lib/mailDb';
import { n8nEnquiryMails } from '@/modules/enquiry/server/intake';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/**
 * n8n "Ceebuild – Read enquiry mails" (Rev 2 §2): mails of info@ that look like enquiries and were
 * not read yet, oldest first, with the Gemini prompt / schema / model.
 * GET /api/n8n/enquiry-mails?days=7 (limit ignored – no cap, Puja 25-12-2026)   (backfill: days=90)   header x-api-key: N8N_API_KEY
 */
export async function GET(req: Request) {
  if (!isN8nRequest(req)) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  if (!mailDbConfigured()) return Response.json({ error: 'MAIL_API_URL is not set on the dashboard (email portal API).' }, { status: 503 });
  const url = new URL(req.url);
  const days = Math.min(Math.max(Number(url.searchParams.get('days')) || 7, 1), 120);
  // Puja 23-12-2026 ("enquiry entries automatic uthna tha"): the n8n workflow runs once a day with limit=3, so mails
  // waited for days. At least ENQUIRY_MAILS_MIN_PER_RUN (plan_settings / env, default 10) are handed over per run.
  // Puja 25-12-2026 ("limit nahi hogi"): NO cap – every fresh enquiry mail is handed over in each run, whatever limit n8n
  // asks for (only the AI-down pause below and probeLimit while AI is down stay).
  void url.searchParams.get('limit');
  const limit = Number.MAX_SAFE_INTEGER;
  // AI spend guard: while AI is paused (budget) n8n gets no mails to send to Gemini.
  if (await aiPausedNow()) return Response.json({ aiPaused: true, message: AI_PAUSED_MESSAGE, candidates: 0, mails: [] });
  try {
    return Response.json(await n8nEnquiryMails(days, limit, url.searchParams.get('backfill') === '1'));
  } catch (e) {
    console.error('[n8n enquiry-mails]', e);
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
