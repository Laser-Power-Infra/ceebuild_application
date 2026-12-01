import { NextResponse } from 'next/server';
import { requireUser } from '@/lib/auth/server';
import { rolesWith } from '@/lib/auth/permissions';
import { cardPdf } from '@/modules/production/server/cardPdf';

export const dynamic = 'force-dynamic';

// Production card PDF with QR and the part drawings appended (?card=<id> or ?plan=<id>).
export async function GET(req: Request) {
  const auth = await requireUser(rolesWith('production.view'));
  if (auth.error) return auth.error;
  const sp = new URL(req.url).searchParams;
  try {
    const { bytes, fileName } = await cardPdf({ cardId: Number(sp.get('card')) || null, planId: Number(sp.get('plan')) || null });
    return new Response(new Uint8Array(bytes), { status: 200, headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${fileName.replace(/[^a-zA-Z0-9._-]/g, '_')}"`, 'Cache-Control': 'private, no-store' } });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
}
