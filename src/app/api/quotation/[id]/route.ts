import { NextResponse } from 'next/server';
import { docketBomGate } from '@/modules/bomCheck/server/query';
import { loadOfferData } from '@/modules/offer/server/data';
import { docketRateGateBlocker } from '@/modules/costing/server/rateAge';

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const docketId = Number(id);

    if (isNaN(docketId)) {
      return NextResponse.json({ error: 'Invalid docket ID' }, { status: 400 });
    }

    // Offer content (docket + priced lines) is shared with the server-side offer PDF (src/modules/offer).
    const data = await loadOfferData(docketId);
    if (!data) {
      return NextResponse.json({ error: 'Docket party record not found' }, { status: 404 });
    }

    // Puja 01-12: the offer PDF cannot be generated until the BOM check is approved (auto / Puja).
    const bomGate = await docketBomGate(docketId).catch(() => ({ ok: false, label: 'BOM check status unavailable', reason: 'Could not read the BOM check – try again.', runId: null, queued: false }));
    // Puja 06-12-2026: a used rate older than RATE_AGE_DAYS RED_DAYS blocks the PDF / print (Admin override on the docket costing page).
    const rateBlock = await docketRateGateBlocker(docketId);
    const rateGate = { ok: !rateBlock, reason: rateBlock };
    return NextResponse.json({ docket: data.docket, items: data.items, approvalTerm: data.approvalTerm, weldTerms: data.weldTerms, bomGate, rateGate });
  } catch (error) {
    console.error('Error fetching quotation data:', error);
    return NextResponse.json({ error: 'Failed to fetch quotation data' }, { status: 500 });
  }
}
