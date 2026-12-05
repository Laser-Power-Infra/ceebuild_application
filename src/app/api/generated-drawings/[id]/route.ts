import { NextResponse } from 'next/server';
import { UserError } from '@/lib/actionResult';
import { getSessionUser } from '@/lib/auth/server';
import { generatedDrawingPdf, partDrawingIdFor } from '@/modules/drawingCapture/server/service';
import { currentPartDrawings, stampGeneratedDrawing } from '@/modules/drawingValidation/server/service';
import { norm } from '@/lib/drawingmap/mapping';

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
      // The mark's current production drawing: a stored drawing file (uploaded, or made by "Generate missing
      // part drawings" – one page per mark) or a generated part drawing, whichever is newest.
      const current = (await currentPartDrawings([orderId])).get(`${orderId}|${norm(mark)}`);
      if (current?.kind === 'DF') {
        // Relative Location: behind the server's proxy req.url carries the container's internal host.
        // One part = one single-page PDF (Puja 05-12-2026: Satya sees only that part, never the whole sheet set); a
        // generated file is re-drawn there with the part's dimensional view on ~70 % of the page.
        const to = `/api/drawings/open?id=${current.id}${current.page !== null ? `&page=${current.page + 1}` : ''}&mark=${encodeURIComponent(mark)}`;
        return new Response(null, { status: 302, headers: { Location: to, 'Cache-Control': 'no-store' } });
      }
      const found = current?.kind === 'GD' ? current.id : await partDrawingIdFor(orderId, mark);
      if (!found) {
        const msg = `No part drawing yet for mark ${mark}. Open the order's Drawing Validation page and press "Generate missing part drawings" (part drawings are made after the client approves the assembly drawing).`;
        return new NextResponse(msg, { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });
      }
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
