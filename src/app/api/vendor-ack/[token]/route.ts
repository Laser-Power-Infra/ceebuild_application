import { NextResponse, type NextRequest } from 'next/server';
import { UserError } from '@/lib/actionResult';
import { acknowledgeNotice } from '@/modules/vendor/server/notices';

export const dynamic = 'force-dynamic';

/**
 * Vendor acknowledgement / reply (public, no login – the random token is the key, and it opens only
 * that one discrepancy). POST { name, response, reply }. Exempt from the session check in proxy.ts.
 */
export async function POST(req: NextRequest, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params;
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  try {
    return NextResponse.json(await acknowledgeNotice(token, body));
  } catch (e) {
    if (e instanceof UserError) return NextResponse.json({ error: e.message }, { status: 400 });
    console.error('[vendor-ack]', e);
    return NextResponse.json({ error: 'Could not save your reply' }, { status: 500 });
  }
}
