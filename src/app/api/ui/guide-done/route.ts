import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth/server';
import { logGuideDone } from '@/lib/ui/hubServer';

export const dynamic = 'force-dynamic';

/** "Guide this screen" finished: logged per user and screen (rule 58). */
export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as { screen?: unknown } | null;
  const screen = typeof body?.screen === 'string' ? body.screen : 'unknown';
  const user = await getSessionUser().catch(() => null);
  await logGuideDone(user?.id ?? null, screen);
  return NextResponse.json({ ok: true });
}
