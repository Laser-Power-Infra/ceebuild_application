import { NextResponse, type NextRequest } from 'next/server';
import { requireUser } from '@/lib/auth/server';
import { rolesWith } from '@/lib/auth/permissions';
import { getObject, s3Configured } from '@/lib/s3';
import { driveRedirect } from '@/lib/fileLink';

export const dynamic = 'force-dynamic';

/** Opens a QA file (?key=qa-records/...) for signed-in users. */
export async function GET(req: NextRequest) {
  const auth = await requireUser(rolesWith('drawings.file'));
  if (auth.error) return auth.error;
  if (!s3Configured) return NextResponse.json({ error: 'File storage is not configured on the server.' }, { status: 503 });
  const key = req.nextUrl.searchParams.get('key') ?? '';
  if (!key.startsWith('qa-records/') || key.includes('..')) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  // Drive store: open the Drive link directly (anyone with the link), the app only checks access.
  const toDrive = await driveRedirect(key, req);
  if (toDrive) return toDrive;
  const object = await getObject(key);
  if (!object) return NextResponse.json({ error: 'File not found' }, { status: 404 });
  const name = key.split('/').pop()!.replace(/[^a-zA-Z0-9._-]/g, '_');
  const inline = /^(application\/pdf|image\/)/.test(object.contentType);
  return new Response(Buffer.from(object.body), {
    status: 200,
    headers: {
      'Content-Type': inline ? object.contentType : 'application/octet-stream',
      'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${name}"`,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store',
    },
  });
}
