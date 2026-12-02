import { isN8nRequest } from '@/lib/n8n';
import { getObject, s3Configured } from '@/lib/s3';
import { sharedFileForN8n } from '@/modules/assembly/server/drive';

export const dynamic = 'force-dynamic';

/**
 * n8n → app: GET ?id=<drawing file id> returns the PDF bytes of a file listed in an open
 * "order-drive-upload" request (WP4). Header x-api-key: N8N_API_KEY. Any other file = 404.
 */
export async function GET(req: Request) {
  if (!isN8nRequest(req)) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  if (!s3Configured) return Response.json({ error: 'File storage is not configured on the server.' }, { status: 503 });
  const id = Number(new URL(req.url).searchParams.get('id'));
  if (!Number.isInteger(id) || id <= 0) return Response.json({ error: 'id missing' }, { status: 400 });
  const f = await sharedFileForN8n(id);
  if (!f) return Response.json({ error: 'Not an open Drive upload file' }, { status: 404 });
  const obj = await getObject(f.s3Key);
  if (!obj) return Response.json({ error: 'File not found' }, { status: 404 });
  return new Response(Buffer.from(obj.body), {
    headers: { 'Content-Type': f.mimeType || obj.contentType || 'application/pdf', 'Content-Disposition': `attachment; filename="${f.fileName.replace(/[^a-zA-Z0-9._-]/g, '_')}"`, 'Cache-Control': 'no-store' },
  });
}
