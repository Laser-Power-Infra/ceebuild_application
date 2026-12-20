import { NextResponse } from 'next/server';
import { UserError } from '@/lib/actionResult';
import { getSessionUser } from '@/lib/auth/server';
import { orderDrawingSetPdf } from '@/modules/drawingValidation/server/drawingSet';
import { makeDrawingSetToken } from '@/lib/drawingmap/setLink';

/**
 * Complete drawing set of an order (Puja 19-12-2026): master list of all marks (length, qty) + per approved drawing the
 * client's approved sheet and the latest part drawings of its marks, one PDF, signed-in users only, never cached.
 *   /api/orders/<orderId>/drawing-set
 */
export const maxDuration = 300;

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser().catch(() => null);
  if (!user) return NextResponse.json({ error: 'Sign in to view drawings' }, { status: 401 });
  const orderId = Number((await params).id);
  if (!Number.isInteger(orderId) || orderId <= 0) return NextResponse.json({ error: 'Invalid order id' }, { status: 400 });
  // ?link=1 = a no-login view link for this order (7 days), for sharing on WhatsApp / mail.
  if (new URL(req.url).searchParams.get('link')) {
    const host = req.headers.get('x-forwarded-host') ?? req.headers.get('host');
    const base = process.env.APP_BASE_URL || (host ? `https://${host}` : new URL(req.url).origin);
    const url = `${base.replace(/\/$/, '')}/drawing-set/${makeDrawingSetToken(orderId, process.env.AUTH_SECRET ?? '')}`;
    return new Response(`<!doctype html><meta name="viewport" content="width=device-width"><p style="font:16px sans-serif">View link (no login, valid 7 days):<br><a href="${url}">${url}</a></p>`, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
  }
  try {
    const r = await orderDrawingSetPdf(orderId);
    return new Response(Buffer.from(r.bytes), { headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${r.fileName}"`, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' } });
  } catch (e) {
    if (e instanceof UserError) return NextResponse.json({ error: e.message }, { status: 404 });
    console.error('drawing set pdf', e);
    return NextResponse.json({ error: 'Could not make the drawing set' }, { status: 500 });
  }
}
