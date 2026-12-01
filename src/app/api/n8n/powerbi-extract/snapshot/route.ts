import { isN8nRequest } from '@/lib/n8n';
import { s11Snapshot } from '@/modules/powerbi/server/overview';

export const dynamic = 'force-dynamic';

/**
 * Google Sheet "CEEBUILD POWER BI EXTRACT" feed for n8n (the server has no Google credentials).
 * GET                       -> { sheet, readme: {header, rows}, runLog: {header, rows}, tables: [{table, tab, rows, lastRefresh}] }
 * GET ?table=<name>[&offset=0&limit=50000] -> { table, tab, header, total, offset, next, rows: string[][] }
 *   (columns: source, tab, row, loaded_on, then the Power BI columns as text; page with `next` until null)
 * header x-api-key: N8N_API_KEY. Steps in docs/S11_POWERBI.md.
 */
export async function GET(req: Request) {
  if (!isN8nRequest(req)) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  const u = new URL(req.url);
  const table = u.searchParams.get('table');
  try {
    const r = await s11Snapshot({ table, offset: Number(u.searchParams.get('offset') ?? 0) || 0, limit: Number(u.searchParams.get('limit') ?? 50_000) || 50_000 });
    if (!r) return Response.json({ error: `Table "${table}" not found` }, { status: 404 });
    return Response.json(r);
  } catch (e) {
    console.error('[n8n powerbi-extract snapshot]', e);
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
