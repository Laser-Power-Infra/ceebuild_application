import { NextResponse, type NextRequest } from 'next/server';
import { requireUser } from '@/lib/auth/server';
import { rolesWith } from '@/lib/auth/permissions';
import { UserError } from '@/lib/actionResult';
import { qcPdf } from '@/modules/tmpl/server/qcEmail';

export const dynamic = 'force-dynamic';

/** SAT-04 QC summary PDF (server-side, the same file "Email PDF" attaches). ?order=<id>; production.view. */
export async function GET(req: NextRequest) {
  const auth = await requireUser(rolesWith('production.view'));
  if (auth.error) return auth.error;
  const id = Number(req.nextUrl.searchParams.get('order'));
  if (!Number.isSafeInteger(id) || id <= 0) return NextResponse.json({ error: 'Bad order' }, { status: 400 });
  try {
    const pdf = await qcPdf(id);
    return new Response(Buffer.from(pdf.bytes), { headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${pdf.fileName}"`, 'Cache-Control': 'private, no-store' } });
  } catch (e) {
    if (e instanceof UserError) return NextResponse.json({ error: e.message }, { status: 404 });
    throw e;
  }
}
