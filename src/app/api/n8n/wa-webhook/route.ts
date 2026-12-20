import { recordWebhook } from '@/modules/stores/server/waLog';

export const dynamic = 'force-dynamic';

/** Evolution webhook (MESSAGES_UPSERT): every WhatsApp message in / out stored (Puja 21-12-2026). ?token= must match. */
export async function POST(req: Request) {
  const want = (process.env.WA_WEBHOOK_TOKEN || process.env.N8N_API_KEY || '').replace(/^["']|["']$/g, '').trim();
  const got = new URL(req.url).searchParams.get('token') ?? req.headers.get('x-api-key') ?? '';
  if (!want || got !== want) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  const body = await req.json().catch(() => null);
  if (!body) return Response.json({ error: 'JSON body required' }, { status: 400 });
  return Response.json(await recordWebhook(body));
}
