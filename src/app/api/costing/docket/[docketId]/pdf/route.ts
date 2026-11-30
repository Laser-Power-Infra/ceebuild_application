import { NextResponse } from 'next/server';
import { UserError } from '@/lib/actionResult';
import { docketCostingPdf } from '@/modules/costing/server/costingPdf';
import { costingPdfUser, pdfResponse } from '../../../pdfAuth';

export const dynamic = 'force-dynamic';

/** Internal costing PDF of every item of a docket (summary + one sheet per costed item). costing.view, signed in only. */
export async function GET(req: Request, { params }: { params: Promise<{ docketId: string }> }) {
  const auth = await costingPdfUser();
  if (auth.error) return auth.error;
  const { docketId } = await params;
  const id = Number(docketId);
  if (!Number.isSafeInteger(id) || id <= 0) return NextResponse.json({ error: 'Invalid docket id' }, { status: 400 });
  try {
    const f = await docketCostingPdf(id, auth.user.name);
    if (!f) return NextResponse.json({ error: 'Docket not found' }, { status: 404 });
    return pdfResponse(f.pdf, f.fileName, new URL(req.url).searchParams.get('download') === '1');
  } catch (err) {
    if (err instanceof UserError) return NextResponse.json({ error: err.message }, { status: 422 });
    console.error('Docket costing PDF failed', err);
    return NextResponse.json({ error: 'Failed to build the costing PDF' }, { status: 500 });
  }
}
