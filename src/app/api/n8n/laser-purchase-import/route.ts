import { isN8nRequest } from '@/lib/n8n';
import { UserError } from '@/lib/actionResult';
import { importLaserBatch, type LaserBatchInput } from '@/modules/legacy/server/laserPurchase';

export const dynamic = 'force-dynamic';

/**
 * Project purchase history (Laser Power BI) – regular update by n8n (rule 245, Puja 11-12-2026; the first load is the
 * Maintenance job LASER_PURCHASE_HIST_1112). One tab per batch, same loader and mapping rules as the file:
 *   { snapshotDate: "2026-12-09", tab: "ONE PAGER - PO Detail", header: ["VRNO", "ITEM_CODE", …], rows: [[…], …], startRow?: 2 }
 *   { snapshotDate, tab, rows: [ { VRNO, ITEM_CODE, … }, … ] }                 (objects: their keys = header, in order;
 *                                                                            n8n's row_number gives the sheet row no.)
 *   { batches: [ { … }, … ] }                                                  (several at once, max 20)
 *   add dryRun: true for counts without writing.
 * All batches of one snapshotDate (+ sourceTitle) go to one snapshot (source N8N); rows keep their sheet row no., so a
 * batch posted again with the same startRow adds nothing. Raw tabs (About, Summaries & Lists) need no header. Reply per
 * batch: { snapshotId, tab, rowsIn, rows, inserted, skipped, pos, ceebuildPos, notMapped, headerNotes } or { error }.
 */
export async function POST(req: Request) {
  if (!isN8nRequest(req)) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const body = (await req.json()) as Record<string, unknown>;
    const list = (Array.isArray(body?.batches) ? body.batches : [body]) as LaserBatchInput[];
    if (!list.length || list.length > 20) throw new UserError('Send 1 to 20 batches.');
    const results: Record<string, unknown>[] = [];
    for (const b of list) {
      try {
        results.push(await importLaserBatch({ ...b, snapshotDate: b?.snapshotDate ?? body?.snapshotDate, dryRun: b?.dryRun ?? body?.dryRun }));
      } catch (e) {
        if (!(e instanceof UserError)) throw e;
        results.push({ tab: b?.tab ?? null, error: e.message });
      }
    }
    const failed = results.filter((x) => 'error' in x).length;
    return Response.json(Array.isArray(body?.batches) ? { results } : results[0], { status: failed === results.length ? 400 : 200 });
  } catch (e) {
    if (e instanceof UserError) return Response.json({ error: e.message }, { status: 400 });
    console.error('[n8n laser-purchase-import]', e);
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
