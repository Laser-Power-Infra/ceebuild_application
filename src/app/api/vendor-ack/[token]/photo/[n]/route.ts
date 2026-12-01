import { NextResponse, type NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getObject, s3Configured } from '@/lib/s3';
import { noticeByToken } from '@/modules/vendor/server/notices';

export const dynamic = 'force-dynamic';

/** Photo n (1-based) of the receipt behind a discrepancy notice, for the vendor's page (token only). */
export async function GET(_req: NextRequest, ctx: { params: Promise<{ token: string; n: string }> }) {
  const { token, n } = await ctx.params;
  const notice = await noticeByToken(token);
  if (!notice || !s3Configured) return new NextResponse('Not found', { status: 404 });
  const r = await prisma.rmReceipt.findUnique({ where: { id: notice.receiptId }, select: { photos: true } });
  const photos = (Array.isArray(r?.photos) ? r.photos : []) as { key?: string }[];
  const key = photos[Number(n) - 1]?.key;
  if (!key || !key.startsWith('rm-receipts/')) return new NextResponse('Not found', { status: 404 });
  const obj = await getObject(key);
  if (!obj) return new NextResponse('Not found', { status: 404 });
  const type = /^image\//.test(obj.contentType) ? obj.contentType : 'application/octet-stream';
  return new Response(Buffer.from(obj.body), { headers: { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store' } });
}
