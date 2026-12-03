import { NextResponse } from 'next/server';
import { UserError } from '@/lib/actionResult';
import { regretLetterPdf } from '@/modules/offer/server/regret';
import { costingPdfUser, pdfResponse } from '../../../pdfAuth';

/** Regret letter PDF of an enquiry closed as REGRET (03-12-2026 r4). Download only – never mailed. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await costingPdfUser();
  if (auth.error) return auth.error;
  const { id } = await params;
  const n = Number(id);
  if (!Number.isSafeInteger(n) || n <= 0) return NextResponse.json({ error: 'Invalid enquiry id' }, { status: 400 });
  try {
    const f = await regretLetterPdf(n);
    return pdfResponse(f.bytes, f.fileName, new URL(req.url).searchParams.get('download') === '1');
  } catch (err) {
    if (err instanceof UserError) return NextResponse.json({ error: err.message }, { status: 409 });
    console.error('Regret letter PDF failed', err);
    return NextResponse.json({ error: 'Failed to build the regret letter' }, { status: 500 });
  }
}
