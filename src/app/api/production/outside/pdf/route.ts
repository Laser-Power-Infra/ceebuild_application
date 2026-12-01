import { NextResponse } from 'next/server';
import { requireUser } from '@/lib/auth/server';
import { rolesWith } from '@/lib/auth/permissions';
import { outsideCardPdf, outsideChallanPdf } from '@/modules/outsideJob/server/pdf';

export const dynamic = 'force-dynamic';

// Outside job-work card PDF (?card=<id>, part drawing appended) or challan PDF (?challan=<id> / ?challanNo=).
export async function GET(req: Request) {
  const auth = await requireUser(rolesWith('production.view'));
  if (auth.error) return auth.error;
  const sp = new URL(req.url).searchParams;
  try {
    const card = Number(sp.get('card')) || null;
    const { bytes, fileName } = card ? await outsideCardPdf(card) : await outsideChallanPdf({ id: Number(sp.get('challan')) || null, challanNo: sp.get('challanNo') });
    return new Response(new Uint8Array(bytes), { status: 200, headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${fileName.replace(/[^a-zA-Z0-9._-]/g, '_')}"`, 'Cache-Control': 'private, no-store' } });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
}
