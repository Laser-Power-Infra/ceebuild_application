import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth/server';
import { isLang } from '@/lib/ui/hub';
import { saveLang } from '@/lib/ui/hubServer';

export const dynamic = 'force-dynamic';

/** Save the signed-in user's screen language (rule 50). Guests keep the browser cookie only. */
export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as { lang?: unknown } | null;
  if (!isLang(body?.lang)) return NextResponse.json({ error: 'Unknown language' }, { status: 400 });
  const user = await getSessionUser().catch(() => null);
  if (!user) return NextResponse.json({ saved: false });
  return NextResponse.json({ saved: await saveLang(user.id, body.lang) });
}
