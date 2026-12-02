import { isN8nRequest } from '@/lib/n8n';
import { UserError } from '@/lib/actionResult';
import { raiseIfOut } from '@/modules/controls/server/leakage';

export const dynamic = 'force-dynamic';

/**
 * A reading for a leakage check that has no app data yet (RM yield, scrap weight / rate, weighbridge,
 * contractor bill, freight vs master, consumables per MT, diesel): evaluated against leakage_tolerances,
 * flagged once per dedupeKey. POST { checkCode, actual, expected, refLabel?, partyName?, orderId?, period?, detail?, dedupeKey? }
 */
export async function POST(req: Request) {
  if (!isN8nRequest(req)) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const s = (k: string) => (b[k] === undefined || b[k] === null || b[k] === '' ? null : String(b[k]));
    const orderId = Number(b.orderId);
    const r = await raiseIfOut(
      { checkCode: String(b.checkCode ?? ''), actual: Number(b.actual), expected: Number(b.expected), refLabel: s('refLabel'), partyName: s('partyName'), orderId: Number.isInteger(orderId) && orderId > 0 ? orderId : null, period: s('period'), detail: s('detail'), dedupeKey: s('dedupeKey'), source: 'N8N' },
      'n8n (automatic)',
    );
    return Response.json(r);
  } catch (e) {
    if (e instanceof UserError) return Response.json({ error: e.message }, { status: 400 });
    console.error('[n8n leakage-reading]', e);
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
