import { NextResponse } from 'next/server';
import { orderForDrawingSetToken } from '@/lib/drawingmap/setLink';
import { orderDrawingSetPdf } from '@/modules/drawingValidation/server/drawingSet';

/** No-login view of one order's drawing set through a signed, expiring link (Puja 20-12-2026). */
export const maxDuration = 300;

export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const orderId = orderForDrawingSetToken((await params).token, process.env.AUTH_SECRET ?? '');
  if (!orderId) return new NextResponse('This link has expired or is not valid. Please ask Ceebuild for a new one.', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  try {
    const r = await orderDrawingSetPdf(orderId);
    return new Response(Buffer.from(r.bytes), { headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${r.fileName}"`, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } });
  } catch (e) {
    console.error('drawing set link', e);
    return new NextResponse('Could not make the drawing set', { status: 500 });
  }
}
