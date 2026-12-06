import { N8N_USER, isN8nRequest } from '@/lib/n8n';
import { UserError } from '@/lib/actionResult';
import { importTallyRows } from '@/modules/finance/server/tallyImport';

export const dynamic = 'force-dynamic';

/**
 * Daily Tally auto-sync (Puja 01-12-2026). n8n posts the rows of one or more Tally reports (as exported,
 * JSON objects with the Tally column names):
 *   { report: "T01", rows: [ { GUID, ALTERID, DATE, VOUCHERNUMBER, ... }, ... ] }
 *   { report: "T10", asOnDate: "2026-12-01", rows: [...] }          (outstanding snapshots need the report date)
 *   { reports: [ { report, asOnDate?, rows }, ... ] }                (several at once)
 *   add dryRun: true for a reconciliation without writing.
 * Allowed reports: every code in TALLY_REPORTS (T01-T18 + T02O / T08O; see /finance/tally-coverage). Append by GUID, never deleted; rows before
 * 01-04-2025 are skipped. Reply per report: { report, table, runId, rowsIn, inserted, updated, unchanged,
 * skippedBeforeFrom, rejected, errors[] }. The app never connects to Tally itself.
 */
export async function POST(req: Request) {
  if (!isN8nRequest(req)) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const body = (await req.json()) as Record<string, unknown>;
    const list = (Array.isArray(body?.reports) ? body.reports : [body]) as Record<string, unknown>[];
    if (!list.length || list.length > 20) throw new UserError('Send 1 to 20 reports.');
    const results = [];
    for (const r of list) {
      try {
        results.push(
          await importTallyRows(String(r?.report ?? ''), (r?.rows ?? []) as Record<string, unknown>[], {
            source: 'N8N',
            fileName: typeof r?.fileName === 'string' ? r.fileName : null,
            asOnDate: typeof r?.asOnDate === 'string' ? r.asOnDate : null,
            dryRun: r?.dryRun === true || body?.dryRun === true,
            byName: 'n8n (automatic)',
          }),
        );
      } catch (e) {
        if (!(e instanceof UserError)) throw e;
        results.push({ report: r?.report ?? null, error: e.message });
      }
    }
    const failed = results.filter((x) => 'error' in x).length;
    // Save the reconciliation's matches in the Tally link table after a real load (display only; never blocks the import).
    if (body?.dryRun !== true && failed < results.length) {
      const { refreshTallyLinks } = await import('@/modules/finance/server/tallyLinks');
      await refreshTallyLinks().catch(() => null);
      // Sales <-> order mapping (Puja 06-12-2026): rule matches link, scrap = no order, AI picks stay in the AI review list.
      if (list.some((r) => String(r?.report ?? '').toUpperCase() === 'T01')) {
        const { runSalesOrderAutoLink } = await import('@/modules/finance/server/salesOrderMap');
        await runSalesOrderAutoLink(N8N_USER).catch((e) => console.error('[n8n tally-import] sales map', e));
      }
      // Receipts -> orders = app collections (fix list 10), after the sales map so new invoice links are used.
      if (list.some((r) => ['T01', 'T09'].includes(String(r?.report ?? '').toUpperCase()))) {
        const { runReceiptAutoLink } = await import('@/modules/finance/server/receiptMap');
        await runReceiptAutoLink(N8N_USER).catch((e) => console.error('[n8n tally-import] receipts map', e));
      }
    }
    return Response.json(Array.isArray(body?.reports) ? { results } : results[0], { status: failed === results.length ? 400 : 200 });
  } catch (e) {
    if (e instanceof UserError) return Response.json({ error: e.message }, { status: 400 });
    console.error('[n8n tally-import]', e);
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
