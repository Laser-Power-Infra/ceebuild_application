import { NextResponse, type NextRequest } from 'next/server';
import { requireUser } from '@/lib/auth/server';
import { rolesWith } from '@/lib/auth/permissions';
import { UserError } from '@/lib/actionResult';
import { annexurePdf } from '@/modules/purchase/server/section';

export const dynamic = 'force-dynamic';

/** PO annexure PDF (Purchase section): signed in, purchase.edit (it carries rates). */
export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireUser(rolesWith('purchase.edit'));
  if (auth.error) return auth.error;
  const id = Number((await ctx.params).id);
  try {
    const pdf = await annexurePdf(id);
    return new Response(Buffer.from(pdf.bytes), { headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${pdf.fileName}"`, 'Cache-Control': 'private, no-store' } });
  } catch (e) {
    if (e instanceof UserError) return NextResponse.json({ error: e.message }, { status: 404 });
    throw e;
  }
}
