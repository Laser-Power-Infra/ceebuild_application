import { NextResponse, type NextRequest } from 'next/server';
import { getSessionUser } from '@/lib/auth/server';
import { getObject, s3Configured } from '@/lib/s3';
import { driveRedirect } from '@/lib/fileLink';
import { repositoryFile } from '@/modules/orders/server/docRepository';

export const dynamic = 'force-dynamic';

/**
 * Opens one file of the contract document repository: ?src=<source>&id=<row id>. The row must belong to the
 * order and the role must be allowed its folder (PO / contract: po.view, billing: money.view). Never takes a raw key.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser().catch(() => null);
  if (!user) return NextResponse.json({ error: 'Sign in to open order documents' }, { status: 401 });
  if (!s3Configured) return NextResponse.json({ error: 'File storage is not configured on the server.' }, { status: 503 });
  const orderId = Number((await params).id);
  const src = req.nextUrl.searchParams.get('src') ?? '';
  const id = Number(req.nextUrl.searchParams.get('id'));
  if (!Number.isInteger(orderId) || orderId <= 0 || !Number.isInteger(id) || id <= 0) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const hit = await repositoryFile(orderId, src, id, user.role);
  if (!hit) return NextResponse.json({ error: 'Not found or not allowed for your role' }, { status: 404 });
  // Drive store: open the Drive link directly (anyone with the link), the app only checks access.
  const toDrive = await driveRedirect(hit.key, req);
  if (toDrive) return toDrive;
  const object = await getObject(hit.key);
  if (!object) return NextResponse.json({ error: 'File not found in storage' }, { status: 404 });
  const name = hit.name.replace(/[^a-zA-Z0-9._-]/g, '_');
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
