import { isN8nRequest } from '@/lib/n8n';
import { markScrapNotice, scrapVoiceForN8n, scrapYard } from '@/modules/stores/server/scrap';

export const dynamic = 'force-dynamic';

/**
 * Weekly Hindi WhatsApp voice note to the MD on scrap ready, or at the threshold (Puja 01-12-2026).
 * n8n schedule (e.g. daily 10:00):
 *   GET  -> { yardKg, thresholdKg, ready, due }                        (read only)
 *   POST {}                         -> { due: false, reason, wouldSend? } | { due: true, noticeId, to, toName, lang: 'hi', text }
 *        n8n turns `text` into a voice note (TTS) and sends it to `to`, then confirms:
 *   POST { noticeId, ok, error? }   -> { ok: true }
 * Auto-send flag (stores_settings.scrap_voice_auto_send) OFF or MD number missing (pending input) = due false.
 * Headers: x-api-key (N8N_API_KEY).
 */
export async function GET(req: Request) {
  if (!isN8nRequest(req)) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  const y = await scrapYard();
  return Response.json({ yardKg: y.yardKg, thresholdKg: y.thresholdKg, ready: y.ready, due: y.due, autoSend: y.settings.scrapVoiceAutoSend, mdNumberSet: !!y.settings.mdWhatsapp });
}

export async function POST(req: Request) {
  if (!isN8nRequest(req)) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const b = (await req.json().catch(() => ({}))) as { noticeId?: unknown; ok?: unknown; error?: unknown };
    if (b.noticeId) {
      await markScrapNotice(Number(b.noticeId), b.ok === true, b.error ? String(b.error) : null);
      return Response.json({ ok: true });
    }
    return Response.json(await scrapVoiceForN8n());
  } catch (e) {
    console.error('[n8n scrap-voice]', e);
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
