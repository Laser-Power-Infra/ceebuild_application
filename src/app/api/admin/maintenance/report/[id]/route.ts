import { NextResponse } from 'next/server';
import { requireUser } from '@/lib/auth/server';
import { runReport } from '@/modules/maintenance/server/maintenance';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** Report (xlsx) of one maintenance run – Admin only. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireUser(['Admin']);
  if (auth.error) return auth.error;
  const r = await runReport(Number((await params).id));
  if (!r) return NextResponse.json({ error: 'No report for this run.' }, { status: 404 });
  return new NextResponse(new Uint8Array(r.bytes), {
    headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="${r.name}"` },
  });
}
