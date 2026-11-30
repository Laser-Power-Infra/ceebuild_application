import { NextResponse } from 'next/server';
import { getSessionUser, type AuthUser } from '@/lib/auth/server';
import { can } from '@/lib/auth/permissions';

/**
 * Costing PDFs are money: signed-in users holding costing.view only (Admin / User / Viewer).
 * Production and guests (not signed in) get 403 – unlike the costing pages, nothing here is public.
 */
export async function costingPdfUser(): Promise<{ user: AuthUser; error?: undefined } | { user?: undefined; error: NextResponse }> {
  let user: AuthUser | null;
  try {
    user = await getSessionUser();
  } catch (err) {
    console.error('[auth] session lookup failed:', err);
    return { error: NextResponse.json({ error: 'Authentication service unavailable' }, { status: 503 }) };
  }
  if (!user || user.mustChangePassword || !can(user.role, 'costing.view')) {
    return { error: NextResponse.json({ error: 'Forbidden: sign in with costing access to download the costing PDF' }, { status: 403 }) };
  }
  return { user };
}

export function pdfResponse(pdf: Uint8Array, fileName: string, download: boolean) {
  return new Response(Buffer.from(pdf), {
    status: 200,
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `${download ? 'attachment' : 'inline'}; filename="${fileName.replace(/[^a-zA-Z0-9._-]/g, '_')}"`,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store',
    },
  });
}
