import { NextResponse, type NextRequest } from 'next/server';
import { requireUser } from '@/lib/auth/server';
import { rolesWith } from '@/lib/auth/permissions';
import { getObject, s3Configured } from '@/lib/s3';
import { getLegacyFile } from '@/modules/legacyFiles/server/query';

export const dynamic = 'force-dynamic';

const INLINE = new Set(['application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/bmp']);

/** Opens a downloaded legacy drawing / job card from S3 (signed-in users with drawings.file, like /api/drawings/open). */
export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireUser(rolesWith('drawings.file'));
  if (auth.error) return auth.error;
  if (!s3Configured) return NextResponse.json({ error: 'File storage is not configured on the server.' }, { status: 503 });
  const id = Number((await ctx.params).id);
  const row = Number.isInteger(id) && id > 0 ? await getLegacyFile(id) : null;
  if (!row?.s3Key || row.status !== 'OK') return new NextResponse('This legacy file has not been downloaded.', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  try {
    const object = await getObject(row.s3Key);
    if (!object) return NextResponse.json({ error: 'File not found' }, { status: 404 });
    const type = row.contentType ?? 'application/octet-stream';
    const name = row.s3Key.split('/').pop()!.replace(/[^a-zA-Z0-9._-]/g, '_');
    return new Response(Buffer.from(object.body), {
      status: 200,
      headers: {
        'Content-Type': INLINE.has(type) ? type : 'application/octet-stream',
        'Content-Disposition': `${INLINE.has(type) ? 'inline' : 'attachment'}; filename="${name}"`,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'private, no-store',
      },
    });
  } catch (error) {
    console.error('legacy-files open:', error);
    return NextResponse.json({ error: 'Failed to open the file' }, { status: 500 });
  }
}
