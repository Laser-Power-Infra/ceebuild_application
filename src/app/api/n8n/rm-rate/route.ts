import { isN8nRequest } from '@/lib/n8n';
import { UserError } from '@/lib/actionResult';
import { versionRateFromFeed } from '@/modules/costing/server/rateFeed';

export const dynamic = 'force-dynamic';

/**
 * Item 26 (Puja 30-11): n8n posts the latest ZINC row of the Google Sheet "UIC RM RATE" (owner Samrat):
 * { item: "ZINC", rate: 390, date: "26-11-2026", source: "UIC RM RATE sheet, 26-11-2026" }, or an array
 * of such rows. Steel market index (Puja 06-12-2026): { item: "RM_INDEX ANGLE", rate: 52.4, date, source: "BigMint …" }
 * (or kind: "RM_INDEX", item: "ANGLE"), families CHANNEL / ANGLE / FLAT / ROD, Rs 35–90/kg. A new sheet date or a changed rate becomes a new dated Costing Master version; the same date + rate again changes nothing.
 * Reply per row: { status: CREATED | DUPLICATE, id, value, date } or { error }.
 */
export async function POST(req: Request) {
  if (!isN8nRequest(req)) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const body = await req.json();
    const rows: Record<string, unknown>[] = Array.isArray(body) ? body : [body];
    if (!rows.length || rows.length > 50) throw new UserError('Send 1 to 50 rows.');
    const results = [];
    for (const r of rows) {
      try {
        results.push(await versionRateFromFeed(r ?? {}));
      } catch (e) {
        if (!(e instanceof UserError)) throw e;
        results.push({ error: e.message, item: r?.item ?? null });
      }
    }
    const failed = results.filter((r) => 'error' in r).length;
    return Response.json(Array.isArray(body) ? { results } : results[0], { status: failed === results.length ? 400 : 200 });
  } catch (e) {
    if (e instanceof UserError) return Response.json({ error: e.message }, { status: 400 });
    console.error('[n8n rm-rate]', e);
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
