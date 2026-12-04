import { NextResponse } from 'next/server';
import { UserError } from '@/lib/actionResult';
import { getSessionUser } from '@/lib/auth/server';
import { itemPartDrawingsPdf } from '@/modules/drawingValidation/server/itemPdf';

/**
 * Validation PDF of an item's part drawings (user 04-12-2026), inline, signed-in users only, never cached:
 *   /api/item-part-drawings?order=<id>&item=<itemKey>&per=1|5
 */
export async function GET(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: 'Sign in to view drawings' }, { status: 401 });
  const u = new URL(req.url);
  const orderId = Number(u.searchParams.get('order'));
  const item = u.searchParams.get('item') ?? '';
  const per = u.searchParams.get('per') === '5' ? 5 : 1;
  if (!Number.isInteger(orderId) || orderId <= 0 || !item) return NextResponse.json({ error: 'order and item are required' }, { status: 400 });
  try {
    const r = await itemPartDrawingsPdf(orderId, item, per);
    return new Response(Buffer.from(r.bytes), { headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${r.fileName}"`, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' } });
  } catch (e) {
    if (e instanceof UserError) return NextResponse.json({ error: e.message }, { status: 404 });
    console.error('item part drawings pdf', e);
    return NextResponse.json({ error: 'Could not make the PDF' }, { status: 500 });
  }
}
