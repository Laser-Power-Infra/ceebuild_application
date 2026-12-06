import { NextResponse } from 'next/server';
import { docketBomGate } from '@/modules/bomCheck/server/query';
import { offerPdf } from '@/modules/offer/server/send';
import { docketRateGateBlocker } from '@/modules/costing/server/rateAge';

/**
 * Server-rendered offer PDF of a docket (the PDF the auto-send mails; same content as the quotation
 * page, no internal notes). Blocked like the page until the BOM check is approved.
 */
export async function GET(req: Request, { params }: { params: Promise<{ docketId: string }> }) {
  const { docketId } = await params;
  const id = Number(docketId);
  if (!Number.isSafeInteger(id) || id <= 0) return NextResponse.json({ error: 'Invalid docket id' }, { status: 400 });
  try {
    const gate = await docketBomGate(id);
    if (!gate.ok) return NextResponse.json({ error: `BOM check: ${gate.label}. ${gate.reason ?? ''}`.trim() }, { status: 409 });
    // Puja 06-12-2026: blocked while a used rate is older than RATE_AGE_DAYS RED_DAYS (unless an Admin overrode it).
    const rateBlock = await docketRateGateBlocker(id);
    if (rateBlock) return NextResponse.json({ error: rateBlock }, { status: 409 });
    const f = await offerPdf(id);
    const download = new URL(req.url).searchParams.get('download') === '1';
    return new Response(Buffer.from(f.bytes), {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `${download ? 'attachment' : 'inline'}; filename="${f.fileName.replace(/[^a-zA-Z0-9._-]/g, '_')}"`,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'private, no-store',
      },
    });
  } catch (err) {
    console.error('Offer PDF failed', err);
    return NextResponse.json({ error: 'Failed to build the offer PDF' }, { status: 500 });
  }
}
