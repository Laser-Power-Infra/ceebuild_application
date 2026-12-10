import { isN8nRequest } from '@/lib/n8n';
import { UserError } from '@/lib/actionResult';
import { getObject, s3Configured } from '@/lib/s3';
import { followupFileForN8n, followupMailsForN8n, markFollowupFromN8n } from '@/modules/drawingmap/server/drawingFollowups';

export const dynamic = 'force-dynamic';

/**
 * Drawing follow-ups to clients (Puja 10-12-2026). The app never sends mail itself: n8n (Gmail node on Puja's Laser
 * mailbox, never info@thepptsolution.com) polls GET for rows due now – { mailbox, sendTime, mails: [{ followupId, po,
 * kind, to, cc, subject, body, reminderNo, attachments: [{ fileName, sizeBytes, url }] }] } – downloads each
 * attachment url (GET ?row=&file= with x-api-key = the file bytes), sends the mail (subject tag [CB-DRG-<id>] maps the
 * reply back) and confirms with POST { followupId, status: "SENT", messageId, threadId } or { followupId, status:
 * "FAILED", error }. One send per row and IST day; confirming twice changes nothing.
 */
export async function GET(req: Request) {
  if (!isN8nRequest(req)) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const u = new URL(req.url);
    const row = Number(u.searchParams.get('row'));
    const file = Number(u.searchParams.get('file'));
    if (row || file) {
      if (!s3Configured) return Response.json({ error: 'File storage is not configured on the server.' }, { status: 503 });
      const f = Number.isInteger(row) && Number.isInteger(file) && row > 0 && file > 0 ? await followupFileForN8n(row, file) : null;
      if (!f) return Response.json({ error: 'Not a file of an open drawing follow-up' }, { status: 404 });
      const obj = await getObject(f.s3Key);
      if (!obj) return Response.json({ error: 'File not found' }, { status: 404 });
      return new Response(Buffer.from(obj.body), {
        headers: { 'Content-Type': f.mimeType || obj.contentType || 'application/pdf', 'Content-Disposition': `attachment; filename="${f.fileName.replace(/[^a-zA-Z0-9._-]/g, '_')}"`, 'Cache-Control': 'no-store' },
      });
    }
    const base = (process.env.APP_BASE_URL || process.env.NEXTAUTH_URL || u.origin).replace(/\/+$/, '');
    return Response.json(await followupMailsForN8n(base));
  } catch (e) {
    console.error('[n8n drawing-followups GET]', e);
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}

export async function POST(req: Request) {
  if (!isN8nRequest(req)) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const body = await req.json();
    const rows: Record<string, unknown>[] = Array.isArray(body) ? body : [body];
    if (!rows.length || rows.length > 50) throw new UserError('Send 1 to 50 rows.');
    const results: Record<string, unknown>[] = [];
    for (const r of rows) {
      try {
        results.push(await markFollowupFromN8n(r ?? {}));
      } catch (e) {
        if (!(e instanceof UserError)) throw e;
        results.push({ error: e.message, followupId: r?.followupId ?? null });
      }
    }
    return Response.json(Array.isArray(body) ? { results } : results[0], { status: results.every((r) => 'error' in r) ? 400 : 200 });
  } catch (e) {
    if (e instanceof UserError) return Response.json({ error: e.message }, { status: 400 });
    console.error('[n8n drawing-followups POST]', e);
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
