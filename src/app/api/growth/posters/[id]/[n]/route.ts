import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireUser } from '@/lib/auth/server';
import { rolesWith } from '@/lib/auth/permissions';
import { getObject, s3Configured } from '@/lib/s3';

export const dynamic = 'force-dynamic';

/**
 * One option of a poster request (growth/posters/<id>/option-n.svg|png), signed in with growth.view.
 * Only keys stored on the request are served. SVGs were sanitised when stored and are sent with a
 * CSP that blocks any script / external load, so <img> and the PNG download (canvas) can use them.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string; n: string }> }) {
  const auth = await requireUser(rolesWith('growth.view'));
  if (auth.error) return auth.error;
  if (!s3Configured) return NextResponse.json({ error: 'File storage is not configured on the server.' }, { status: 503 });
  const { id, n } = await params;
  const r = await prisma.posterRequest.findUnique({ where: { id: Number(id) || 0 }, select: { imageKeys: true, deletedAt: true } });
  const keys = ((r?.imageKeys as string[] | null) ?? []).filter((k) => typeof k === 'string' && k.startsWith('growth/posters/'));
  const key = r && !r.deletedAt ? keys[Number(n)] : undefined;
  if (!key) return NextResponse.json({ error: 'Poster not found' }, { status: 404 });
  const obj = await getObject(key).catch(() => null);
  if (!obj) return NextResponse.json({ error: 'Poster not found' }, { status: 404 });
  const svg = key.endsWith('.svg');
  return new Response(Buffer.from(obj.body), {
    headers: {
      'Content-Type': svg ? 'image/svg+xml' : 'image/png',
      'Content-Disposition': `inline; filename="ceebuild-poster-${Number(id)}-${Number(n) + 1}.${svg ? 'svg' : 'png'}"`,
      'Content-Security-Policy': "default-src 'none'; img-src data:; style-src 'unsafe-inline'; sandbox",
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, max-age=3600',
    },
  });
}
