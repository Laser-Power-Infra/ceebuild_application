import { isN8nRequest } from '@/lib/n8n';
import { recordWaReply } from '@/modules/stores/server/common';

export const dynamic = 'force-dynamic';

/**
 * WhatsApp reply in (Puja 20-12-2026: an item stays open until it is closed or a reply comes). n8n / the Evolution
 * webhook posts { from, text, quotedId? } – the quoted message, or "#id" in the text, closes that outbox item (REPLIED).
 */
export async function POST(req: Request) {
  if (!isN8nRequest(req)) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  const b = (await req.json().catch(() => ({}))) as { from?: unknown; text?: unknown; quotedId?: unknown };
  const from = String(b.from ?? '').trim();
  const text = String(b.text ?? '').trim();
  if (!from || !text) return Response.json({ error: 'from and text are required' }, { status: 400 });
  return Response.json(await recordWaReply(from, text, b.quotedId ? String(b.quotedId) : null));
}
