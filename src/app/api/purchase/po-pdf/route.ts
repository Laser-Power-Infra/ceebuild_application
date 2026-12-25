import { NextResponse } from 'next/server';
import { requireUser } from '@/lib/auth/server';
import { rolesWith } from '@/lib/auth/permissions';

export const dynamic = 'force-dynamic';

// Our purchase PO as PDF (rule 372): /api/purchase/po-pdf?id=<purchase_pos.id> – the same file mailed to the supplier.
export async function GET(req: Request) {
  const auth = await requireUser(rolesWith('purchase.view'));
  if (auth.error) return auth.error;
  const id = Number(new URL(req.url).searchParams.get('id'));
  if (!Number.isSafeInteger(id) || id <= 0) return NextResponse.json({ error: 'PO id missing.' }, { status: 400 });
  try {
    const { poPdfBytes } = await import('@/modules/purchase/server/appPo');
    const { bytes, fileName } = await poPdfBytes(id);
    return new Response(Buffer.from(bytes), { status: 200, headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${fileName}"`, 'Cache-Control': 'private, no-store' } });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
}
