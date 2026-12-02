import { NextResponse, type NextRequest } from 'next/server';
import { requireUser } from '@/lib/auth/server';
import { rolesWith } from '@/lib/auth/permissions';
import { UserError } from '@/lib/actionResult';
import { amendmentPdf, bgPackPdf, billPackPdf } from '@/modules/accounts/server/lcbgPdf';

export const dynamic = 'force-dynamic';

/** ACC-02 prints (signed in, billing.view): bill-pack | boe | covering | bg-pack | bg-application | bg-release | amendment. */
export async function GET(_req: NextRequest, ctx: { params: Promise<{ doc: string; id: string }> }) {
  const auth = await requireUser(rolesWith('billing.view'));
  if (auth.error) return auth.error;
  const { doc, id: raw } = await ctx.params;
  const id = Number(raw);
  if (!Number.isSafeInteger(id) || id <= 0) return NextResponse.json({ error: 'Bad id' }, { status: 400 });
  try {
    const pdf =
      doc === 'bill-pack' ? await billPackPdf(id)
      : doc === 'boe' ? await billPackPdf(id, 'BOE')
      : doc === 'covering' ? await billPackPdf(id, 'COVERING')
      : doc === 'bg-pack' ? await bgPackPdf(id)
      : doc === 'bg-application' ? await bgPackPdf(id, 'APPLICATION')
      : doc === 'bg-release' ? await bgPackPdf(id, 'RELEASE')
      : doc === 'amendment' ? await amendmentPdf(id)
      : null;
    if (!pdf) return NextResponse.json({ error: 'Unknown document' }, { status: 404 });
    return new Response(Buffer.from(pdf.bytes), { headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${pdf.fileName}"`, 'Cache-Control': 'private, no-store' } });
  } catch (e) {
    if (e instanceof UserError) return NextResponse.json({ error: e.message }, { status: 404 });
    throw e;
  }
}
