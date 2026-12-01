import { NextResponse, type NextRequest } from 'next/server';
import { requireUser } from '@/lib/auth/server';
import { rolesWith } from '@/lib/auth/permissions';
import { UserError } from '@/lib/actionResult';
import { debitNotePdfOf } from '@/modules/vendor/server/notices';

export const dynamic = 'force-dynamic';

/** Debit note PDF of a discrepancy notice (signed in, money.view). */
export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireUser(rolesWith('money.view'));
  if (auth.error) return auth.error;
  const id = Number((await ctx.params).id);
  try {
    const pdf = await debitNotePdfOf(id);
    return new Response(Buffer.from(pdf.bytes), { headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${pdf.fileName}"`, 'Cache-Control': 'private, no-store' } });
  } catch (e) {
    if (e instanceof UserError) return NextResponse.json({ error: e.message }, { status: 404 });
    throw e;
  }
}
