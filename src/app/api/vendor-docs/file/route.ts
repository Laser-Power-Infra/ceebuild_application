import { NextResponse, type NextRequest } from 'next/server';
import { requireUser } from '@/lib/auth/server';
import { rolesWith } from '@/lib/auth/permissions';
import { prisma } from '@/lib/prisma';
import { getObject, s3Configured } from '@/lib/s3';
import { driveRedirect } from '@/lib/fileLink';
import { VENDOR_DOC_PREFIX } from '@/lib/vendor/contractor';

export const dynamic = 'force-dynamic';

/** Opens the file of a vendor compliance document (?id=<vendor_compliance_docs.id>) for users who can view vendors. */
export async function GET(req: NextRequest) {
  const auth = await requireUser(rolesWith('vendors.view'));
  if (auth.error) return auth.error;
  if (!s3Configured) return NextResponse.json({ error: 'File storage is not configured on the server.' }, { status: 503 });
  const id = Number(req.nextUrl.searchParams.get('id'));
  if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const doc = await prisma.vendorComplianceDoc.findUnique({ where: { id }, select: { fileKey: true, fileName: true } });
  const key = doc?.fileKey ?? '';
  if (!key.startsWith(VENDOR_DOC_PREFIX) || key.includes('..')) return NextResponse.json({ error: 'No file on this document' }, { status: 404 });
  // Drive store: open the Drive link directly (anyone with the link), the app only checks access.
  const toDrive = await driveRedirect(key, req);
  if (toDrive) return toDrive;
  const object = await getObject(key);
  if (!object) return NextResponse.json({ error: 'File not found' }, { status: 404 });
  const name = (doc?.fileName || key.split('/').pop()!).replace(/[^a-zA-Z0-9._-]/g, '_');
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
