import { NextResponse, type NextRequest } from 'next/server';
import { requireUser } from '@/lib/auth/server';
import { rolesWith } from '@/lib/auth/permissions';
import { getObject, s3Configured } from '@/lib/s3';
import { resolveDrawing } from '@/modules/drawingmap/server/files';
import { stampDrawingFile } from '@/modules/drawingValidation/server/service';

export const dynamic = 'force-dynamic';

const INLINE: Record<string, string> = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif' };

/**
 * Opens a drawing inside the app (Puja's mail 9): signed-in users with drawings.file only, never a
 * public or storage URL.
 *   ?kind=APPROVED|PRODUCTION|GTP&no=<drawing no>[&sheet=][&order=]  latest revision
 *   ?kind=FAB&no=<CB/...>                                             latest generated revision
 *   ?id=<drawing file id> | ?set=<fab set id>                          that exact revision (history)
 */
export async function GET(req: NextRequest) {
  const auth = await requireUser(rolesWith('drawings.file'));
  if (auth.error) return auth.error;
  if (!s3Configured) return NextResponse.json({ error: 'File storage is not configured on the server.' }, { status: 503 });
  try {
    const hit = await resolveDrawing(req.nextUrl.searchParams);
    if (!hit) {
      return new NextResponse('No file has been uploaded for this drawing yet.', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });
    }
    const object = await getObject(hit.s3Key);
    if (!object) return NextResponse.json({ error: 'File not found' }, { status: 404 });
    const ext = (hit.fileName.match(/\.([a-z0-9]+)$/i)?.[1] || '').toLowerCase();
    const type = INLINE[ext];
    const safeName = hit.fileName.replace(/[^a-zA-Z0-9._-]/g, '_');
    // Generated part / GA drawings carry the factory validation stamp of the moment (spec section 2).
    let body: Uint8Array = object.body;
    if (hit.fileId && ext === 'pdf') {
      try {
        body = await stampDrawingFile(hit.fileId, object.body);
      } catch (e) {
        console.error('drawings/open stamp:', e);
      }
    }
    return new Response(Buffer.from(body), {
      status: 200,
      headers: {
        'Content-Type': type ?? 'application/octet-stream',
        'Content-Disposition': `${type ? 'inline' : 'attachment'}; filename="${safeName}"`,
        'X-Content-Type-Options': 'nosniff',
        // Latest-revision links must not be cached.
        'Cache-Control': 'private, no-store',
      },
    });
  } catch (error) {
    console.error('drawings/open:', error);
    return NextResponse.json({ error: 'Failed to open the drawing' }, { status: 500 });
  }
}
