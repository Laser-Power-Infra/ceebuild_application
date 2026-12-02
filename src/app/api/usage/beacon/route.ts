import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth/server';
import { parseDevice } from '@/lib/admin/usage';
import { recordBeacon } from '@/modules/admin/server/usage';

export const dynamic = 'force-dynamic';

/**
 * Usage beacon (admin panel 02-12-2026): page views, heartbeats (active / idle seconds) and auto logouts
 * from src/components/ActivityTracker.tsx. Lightweight: one insert, always 204. Any signed-in role
 * (Viewer included, see src/proxy.ts); guests are ignored.
 */
export async function POST(req: Request) {
  try {
    const user = await getSessionUser();
    if (!user) return new NextResponse(null, { status: 204 });
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const ip = (req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || req.headers.get('x-real-ip') || null;
    await recordBeacon(user.id, body, parseDevice(req.headers.get('user-agent')), ip);
  } catch (e) {
    console.error('[usage beacon]', e);
  }
  return new NextResponse(null, { status: 204 });
}
