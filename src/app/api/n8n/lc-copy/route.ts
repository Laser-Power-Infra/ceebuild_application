import { N8N_USER, isN8nRequest } from '@/lib/n8n';
import { UserError } from '@/lib/actionResult';
import { ingestLcMail } from '@/modules/accounts/server/lcbg';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/**
 * n8n posts each attachment (PDF / image) of an LC mail (Puja 06-12-2026: "LC copy AI auto read krega mail se and
 * build in krega"); the app reads it with AI first, then creates / completes the LC (Accounts › LC / BG) unconfirmed:
 * POST /api/n8n/lc-copy?name=LC.pdf&subject=...&from=...&date=2026-12-06&mailId=...   body = the file (raw bytes)
 * Answer: { status: CREATED | UPDATED | DUPLICATE_FILE | NOT_LC | SKIPPED, lcId, note }. Idempotent by file hash.
 */
export async function POST(req: Request) {
  if (!isN8nRequest(req)) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  const url = new URL(req.url);
  const q = (k: string) => url.searchParams.get(k)?.trim() || null;
  try {
    const bytes = Buffer.from(await req.arrayBuffer());
    const mime = (req.headers.get('content-type') || '').split(';')[0].trim();
    return Response.json(
      await ingestLcMail({ name: q('name') ?? 'lc-copy.pdf', bytes, mimeType: mime && mime !== 'application/octet-stream' ? mime : null, subject: q('subject'), from: q('from'), mailDate: q('date'), mailId: q('mailId') }, N8N_USER),
    );
  } catch (e) {
    if (e instanceof UserError) return Response.json({ error: e.message }, { status: 400 });
    console.error('[n8n lc-copy]', e);
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
