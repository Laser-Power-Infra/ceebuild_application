import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth/server';
import { trackerConfig } from '@/modules/admin/server/usage';

export const dynamic = 'force-dynamic';

/** Activity tracker settings for the signed-in user: auto logout (non-admin users) and beacon interval. */
export async function GET() {
  try {
    const user = await getSessionUser();
    if (!user) return NextResponse.json({ signedIn: false }, { headers: { 'Cache-Control': 'no-store' } });
    return NextResponse.json({ signedIn: true, userId: user.id, ...(await trackerConfig(user.id)) }, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    // Settings / tables missing or DB down: track nothing, log nobody out.
    return NextResponse.json({ signedIn: false }, { headers: { 'Cache-Control': 'no-store' } });
  }
}
