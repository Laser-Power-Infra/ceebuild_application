import { NextResponse, type NextRequest } from 'next/server';
import { requireUser } from '@/lib/auth/server';
import { runFile } from '@/modules/maintenance/server/maintenance';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** A file stored by a maintenance run for review (e.g. drawing-pack PDFs of a dry run, rule 247) – Admin only. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireUser(['Admin']);
  if (auth.error) return auth.error;
  const name = req.nextUrl.searchParams.get('name') ?? '';
  const f = name ? await runFile(Number((await params).id), name) : null;
  if (!f) return NextResponse.json({ error: 'No such file for this run.' }, { status: 404 });
  const pdf = /\.pdf$/i.test(f.name);
  return new NextResponse(new Uint8Array(f.bytes), {
    headers: {
      'Content-Type': pdf ? 'application/pdf' : 'application/octet-stream',
      'Content-Disposition': `${pdf ? 'inline' : 'attachment'}; filename="${f.name.replace(/[^a-zA-Z0-9._-]/g, '_')}"`,
      'Cache-Control': 'private, no-store',
    },
  });
}
