import { NextResponse, type NextRequest } from 'next/server';
import { requireUser } from '@/lib/auth/server';
import { rolesWith } from '@/lib/auth/permissions';
import { UserError } from '@/lib/actionResult';
import { buildDossier } from '@/modules/qa/server/dossier';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/** QA dossier PDF of one consignment: /api/qa/dossier?dispatch=<dispatches.id>. */
export async function GET(req: NextRequest) {
  const auth = await requireUser(rolesWith('drawings.file'));
  if (auth.error) return auth.error;
  const id = Number(req.nextUrl.searchParams.get('dispatch'));
  if (!Number.isSafeInteger(id) || id <= 0) return NextResponse.json({ error: 'Pick a dispatch.' }, { status: 400 });
  try {
    const { bytes, fileName } = await buildDossier(id);
    return new Response(Buffer.from(bytes), {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="${fileName}"`,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'private, no-store',
      },
    });
  } catch (e) {
    if (e instanceof UserError) return NextResponse.json({ error: e.message }, { status: 404 });
    console.error('qa dossier', e);
    return NextResponse.json({ error: 'Could not build the dossier.' }, { status: 500 });
  }
}
