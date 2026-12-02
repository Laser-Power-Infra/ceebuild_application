import { NextResponse } from 'next/server';
import { UserError } from '@/lib/actionResult';
import { getSessionUser } from '@/lib/auth/server';
import { generatedDrawingPdf, partDrawingIdFor } from '@/modules/drawingCapture/server/service';
import { stampGeneratedDrawing } from '@/modules/drawingValidation/server/service';

/**
 * Auto part / assembly drawing, viewed inside the app only (Puja 28-11-2026: drawings are not shared
 * as downloadable links): signed-in users, inline, no caching.
 *   /api/generated-drawings/<id>
 *   /api/generated-drawings/part?orderId=<order>&mark=<mark>   latest part drawing of a mark
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: 'Sign in to view drawings' }, { status: 401 });
  const { id } = await params;
  try {
    let drawingId = Number(id);
    if (id === 'part') {
      const u = new URL(req.url);
      const orderId = Number(u.searchParams.get('orderId'));
      const mark = u.searchParams.get('mark') ?? '';
      if (!Number.isInteger(orderId) || orderId <= 0 || !mark) return NextResponse.json({ error: 'orderId and mark are required' }, { status: 400 });
      const found = await partDrawingIdFor(orderId, mark);
      if (!found) return NextResponse.json({ error: `No part drawing generated yet for mark ${mark}` }, { status: 404 });
      drawingId = found;
    }
    if (!Number.isInteger(drawingId) || drawingId <= 0) return NextResponse.json({ error: 'Invalid drawing id' }, { status: 400 });
    const { bytes: raw, fileName } = await generatedDrawingPdf(drawingId);
    // Factory validation stamp (spec section 2): FOR FACTORY VALIDATION until Satya validates the mark.
    const bytes = await stampGeneratedDrawing(drawingId, raw).catch((e) => {
      console.error('generated drawing stamp', e);
      return raw;
    });
    return new Response(Buffer.from(bytes), {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `inline; filename="${fileName}"`,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
      },
    });
  } catch (err) {
    if (err instanceof UserError) return NextResponse.json({ error: err.message }, { status: 404 });
    console.error('generated drawing', err);
    return NextResponse.json({ error: 'Could not make the drawing' }, { status: 500 });
  }
}
