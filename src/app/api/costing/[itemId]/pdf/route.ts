import { NextResponse } from 'next/server';
import { UserError } from '@/lib/actionResult';
import { itemCostingPdf } from '@/modules/costing/server/costingPdf';
import { costingPdfUser, pdfResponse } from '../../pdfAuth';

export const dynamic = 'force-dynamic';

/**
 * Internal costing sheet PDF of a docket item: ?costing=<id> (a saved costing of this item), else the
 * applied costing, else the latest saved one. ?download=1 = attachment. costing.view, signed in only.
 */
export async function GET(req: Request, { params }: { params: Promise<{ itemId: string }> }) {
  const auth = await costingPdfUser();
  if (auth.error) return auth.error;
  const { itemId } = await params;
  const id = Number(itemId);
  if (!Number.isSafeInteger(id) || id <= 0) return NextResponse.json({ error: 'Invalid item id' }, { status: 400 });
  const sp = new URL(req.url).searchParams;
  const cParam = sp.get('costing');
  const costingId = cParam ? Number(cParam) : null;
  if (costingId !== null && (!Number.isSafeInteger(costingId) || costingId <= 0)) return NextResponse.json({ error: 'Invalid costing id' }, { status: 400 });
  try {
    const f = await itemCostingPdf(id, costingId, auth.user.name);
    if (!f) return NextResponse.json({ error: 'No saved costing for this item – save the costing first' }, { status: 404 });
    return pdfResponse(f.pdf, f.fileName, sp.get('download') === '1');
  } catch (err) {
    if (err instanceof UserError) return NextResponse.json({ error: err.message }, { status: 422 });
    console.error('Costing PDF failed', err);
    return NextResponse.json({ error: 'Failed to build the costing PDF' }, { status: 500 });
  }
}
