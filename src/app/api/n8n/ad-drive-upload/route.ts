import { isN8nRequest } from '@/lib/n8n';
import { UserError } from '@/lib/actionResult';
import { adDriveCallback } from '@/modules/assembly/server/drive';

export const dynamic = 'force-dynamic';

/**
 * n8n → app: result of an "order-drive-upload" job (assembly drawings to Drive, WP4). Header x-api-key: N8N_API_KEY.
 * Body: { requestId, ok?: false, error?, folderId?, folderUrl?, files: [{ fileId, driveFileId, url }] }.
 * Only needed when the webhook answered before the upload finished; a synchronous reply with the same
 * shape is applied straight away. Reply: { status: UPLOADED | FAILED, mailStatus, note } or { error }.
 */
export async function POST(req: Request) {
  if (!isN8nRequest(req)) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new UserError('Send one JSON object.');
    return Response.json(await adDriveCallback(body as Record<string, unknown>));
  } catch (e) {
    if (e instanceof UserError) return Response.json({ error: e.message }, { status: 400 });
    console.error('[n8n ad-drive-upload]', e);
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
